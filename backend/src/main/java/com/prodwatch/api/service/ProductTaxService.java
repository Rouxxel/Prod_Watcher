package com.prodwatch.api.service;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import com.prodwatch.api.dto.product.ProductTax;
import com.prodwatch.api.dto.product.TaxRate;
import com.prodwatch.api.entity.Product;
import com.prodwatch.api.error.BusinessRuleException;
import com.prodwatch.api.error.ResourceNotFoundException;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.security.RoleChecker;
import com.prodwatch.api.security.TenantContext;

import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ProductTaxService {

    private final JdbcTemplate jdbc;
    private final AuditService audit;

    public ProductTaxService(JdbcTemplate jdbc, AuditService audit) {
        this.jdbc = jdbc;
        this.audit = audit;
    }

    @Transactional(readOnly = true)
    public List<TaxRate> schedule(CurrentUser user) {
        return jdbc.query("""
                SELECT category_code, effective_from, effective_until, rate, exempt FROM tax_rates
                WHERE ecosystem_id = ? ORDER BY category_code, effective_from
                """, ProductTaxService::readRate, TenantContext.requireEcosystemId(user));
    }

    @Transactional
    public void addRate(TaxRate rate, CurrentUser user) {
        RoleChecker.requireAdmin(user);
        UUID workspace = TenantContext.requireEcosystemId(user);
        if (rate.effectiveUntil() != null && !rate.effectiveUntil().isAfter(rate.effectiveFrom())) {
            throw new BusinessRuleException("The end must follow the start", "INVALID_TAX_PERIOD");
        }
        if (rate.effectiveFrom().getNano() % 1000 != 0
                || (rate.effectiveUntil() != null && rate.effectiveUntil().getNano() % 1000 != 0)) {
            throw new BusinessRuleException("Tax schedule timestamps support microseconds", "INVALID_TAX_PERIOD");
        }
        if (rate.exempt() && rate.rate().signum() != 0) {
            throw new BusinessRuleException("An exempt rate must be zero", "INVALID_TAX_RATE");
        }
        // Serialize first-use category creation with other administrative schedule writes.
        jdbc.queryForObject("SELECT id FROM ecosystems WHERE id = ? FOR UPDATE", UUID.class, workspace);
        if (!categoryExists(workspace, rate.categoryCode())) {
            jdbc.update("INSERT INTO tax_categories (ecosystem_id, code) VALUES (?, ?)", workspace, rate.categoryCode());
        }
        try {
            jdbc.update("""
                    INSERT INTO tax_rates (ecosystem_id, category_code, effective_from, effective_until, rate, exempt)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """, workspace, rate.categoryCode(), rate.effectiveFrom().atOffset(ZoneOffset.UTC),
                    rate.effectiveUntil() == null ? null : rate.effectiveUntil().atOffset(ZoneOffset.UTC),
                    rate.rate(), rate.exempt());
        } catch (DuplicateKeyException ex) {
            throw new BusinessRuleException("A rate already starts at this instant", "DUPLICATE_TAX_PERIOD");
        }
        audit.log(user.getUserId(), "TAX_RATE_CREATED", "ecosystem", workspace,
                rate.categoryCode() + " " + rate.effectiveFrom());
    }

    void assign(Product product, ProductTax tax, CurrentUser user) {
        RoleChecker.requireAdmin(user);
        UUID workspace = TenantContext.requireEcosystemId(user);
        if (!workspace.equals(product.getEcosystemId()) || !categoryExists(workspace, tax.categoryCode())) {
            throw new ResourceNotFoundException("Tax category not found");
        }
        product.setTax(tax);
    }

    /** An empty result identifies an unclassified catalog product. Missing configured rates reject the sale. */
    @Transactional(readOnly = true)
    public Optional<TaxRate> effectiveRate(UUID workspace, Product product, Instant saleTime) {
        if (!workspace.equals(product.getEcosystemId())) {
            throw new ResourceNotFoundException("Product not found");
        }
        ProductTax tax = product.getTax();
        if (tax == null) return Optional.empty();
        // Apply expiry after selecting the latest start so an expired replacement cannot revive an older rate.
        TaxRate rate = jdbc.query("""
                SELECT category_code, effective_from, effective_until, rate, exempt FROM tax_rates
                WHERE ecosystem_id = ? AND category_code = ? AND effective_from <= ?
                ORDER BY effective_from DESC LIMIT 1
                """, ProductTaxService::readRate, workspace, tax.categoryCode(),
                saleTime.truncatedTo(ChronoUnit.MICROS).atOffset(ZoneOffset.UTC)).stream().findFirst()
                .filter(row -> row.effectiveUntil() == null || saleTime.isBefore(row.effectiveUntil()))
                .orElseThrow(() -> new BusinessRuleException("No effective rate for " + tax.categoryCode(),
                        "NO_EFFECTIVE_TAX_RATE"));
        return Optional.of(rate);
    }

    private boolean categoryExists(UUID workspace, String code) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM tax_categories WHERE ecosystem_id = ? AND code = ?)
                """, Boolean.class, workspace, code));
    }

    private static TaxRate readRate(ResultSet row, int index) throws SQLException {
        OffsetDateTime end = row.getObject("effective_until", OffsetDateTime.class);
        return new TaxRate(row.getString("category_code"),
                row.getObject("effective_from", OffsetDateTime.class).toInstant(),
                end == null ? null : end.toInstant(), row.getBigDecimal("rate"), row.getBoolean("exempt"));
    }
}
