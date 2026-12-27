package com.prodwatch.api.service;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.prodwatch.api.dto.imports.OpeningImportRequest;
import com.prodwatch.api.dto.imports.OpeningImportResult;
import com.prodwatch.api.dto.imports.OpeningPreviewRequest.Columns;
import com.prodwatch.api.dto.imports.OpeningPreviewResponse;
import com.prodwatch.api.dto.imports.OpeningPreviewResponse.Row;
import com.prodwatch.api.entity.AppRole;
import com.prodwatch.api.entity.InventoryBalanceId;
import com.prodwatch.api.error.BusinessRuleException;
import com.prodwatch.api.error.OpeningImportConflictException;
import com.prodwatch.api.error.ResourceNotFoundException;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.security.RoleChecker;
import com.prodwatch.api.security.TenantContext;
import jakarta.persistence.EntityManager;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class OpeningImportService {
    private final WarehouseAccess access;
    private final JdbcTemplate jdbc;
    private final NamedParameterJdbcTemplate named;
    private final OpeningImportPreview previews;
    private final ObjectMapper json;
    private final EntityManager entities;
    private final InventoryBalanceService balances;
    private final AuditService audit;

    public OpeningImportService(WarehouseAccess access, JdbcTemplate jdbc, NamedParameterJdbcTemplate named, OpeningImportPreview previews,
            ObjectMapper json, EntityManager entities, InventoryBalanceService balances, AuditService audit) {
        this.access = access;
        this.jdbc = jdbc;
        this.named = named;
        this.previews = previews;
        this.json = json;
        this.entities = entities;
        this.balances = balances;
        this.audit = audit;
    }

    @Transactional
    public OpeningImportResult apply(OpeningImportRequest request, CurrentUser user) {
        UUID tenant = authorizedWorkspace(user);
        // This existing row serializes concurrent first submissions, including previously unseen keys.
        jdbc.queryForObject("select id from ecosystems where id = ? for update", UUID.class, tenant);
        String hash = requestHash(request);
        Receipt existing = find(tenant, request.importKey());
        if (existing != null) {
            requireReceiptSites(tenant, request.importKey(), user);
            if (!existing.hash().equals(hash)) {
                throw new OpeningImportConflictException("Import key already used for another request", "IMPORT_KEY_CONFLICT");
            }
            return existing.result();
        }

        OpeningPreviewResponse preview = matchingPreview(request, user);
        // Hold the resolved catalog and location rows stable while rechecking the preview and writing movements.
        MapSqlParameterSource ids = new MapSqlParameterSource("tenant", tenant)
                .addValue("products", preview.rows().stream().map(Row::productId).collect(Collectors.toSet()))
                .addValue("sites", preview.rows().stream().map(Row::warehouseId).collect(Collectors.toSet()));
        named.queryForList("select id from products where ecosystem_id = :tenant and id in (:products) order by id for update", ids, UUID.class);
        named.queryForList("select id from warehouses where ecosystem_id = :tenant and id in (:sites) order by id for update", ids, UUID.class);
        entities.clear();
        preview = matchingPreview(request, user);
        if (!jdbc.queryForList("select import_key from opening_imports where ecosystem_id = ? and preview_id = ?",
                UUID.class, tenant, preview.previewId()).isEmpty()) {
            throw new OpeningImportConflictException("This preview has already been posted", "PREVIEW_ALREADY_APPLIED");
        }
        OpeningImportResult result = new OpeningImportResult(request.importKey(), preview.previewId(), preview.rows().size());
        jdbc.update("""
                insert into opening_imports (ecosystem_id, import_key, preview_id, request_hash, posted_rows, submitted_by)
                values (?, ?, ?, ?, ?, ?)
                """, tenant, result.importKey(), result.previewId(), hash, result.postedRows(), user.getUserId());
        postRows(tenant, result.importKey(), user.getUserId(), preview.rows());
        audit.logAt(user.getUserId(), "OPENING_STOCK_IMPORTED", "opening_import", result.importKey(),
                Integer.toString(result.postedRows()), preview.rows().stream().map(Row::warehouseId).distinct().toArray(UUID[]::new));
        return result;
    }

    @Transactional(readOnly = true)
    public OpeningImportResult get(UUID key, CurrentUser user) {
        return requireReceipt(authorizedWorkspace(user), key, user);
    }

    @Transactional(readOnly = true)
    public Progress progress(UUID key, CurrentUser user) {
        UUID tenant = authorizedWorkspace(user);
        OpeningImportResult receipt = requireReceipt(tenant, key, user);
        List<RowOutcome> rows = jdbc.query("""
                select row_number, movement_id from opening_import_rows
                where ecosystem_id = ? and import_key = ? order by row_number
                """, (rs, index) -> new RowOutcome(rs.getInt(1), rs.getObject(2, UUID.class)), tenant, key);
        if (rows.size() != receipt.postedRows()) {
            throw new IllegalStateException("Opening import receipt does not match its committed rows");
        }
        return new Progress(receipt.importKey(), receipt.previewId(), "COMPLETED", rows.size(), rows);
    }

    private OpeningImportResult requireReceipt(UUID tenant, UUID key, CurrentUser user) {
        Receipt receipt = find(tenant, key);
        if (receipt == null) throw importNotFound();
        requireReceiptSites(tenant, key, user);
        return receipt.result();
    }

    private void requireReceiptSites(UUID tenant, UUID key, CurrentUser user) {
        var scope = access.forUser(user);
        if (scope.workspaceWide()) return;
        List<UUID> sites = jdbc.queryForList("""
                select distinct m.to_warehouse_id from opening_import_rows r join stock_movements m on r.movement_id = m.id
                where r.ecosystem_id = ? and r.import_key = ?
                """, UUID.class, tenant, key);
        if (sites.isEmpty() || !sites.stream().allMatch(scope::allows))
            throw importNotFound();
    }

    private static ResourceNotFoundException importNotFound() {
        return new ResourceNotFoundException("Opening import not found", "OPENING_IMPORT_NOT_FOUND");
    }

    private static UUID authorizedWorkspace(CurrentUser user) {
        RoleChecker.requireRole(user, AppRole.admin, AppRole.warehouse_manager, AppRole.warehouse_worker);
        return TenantContext.requireEcosystemId(user);
    }

    private OpeningPreviewResponse matchingPreview(OpeningImportRequest request, CurrentUser user) {
        OpeningPreviewResponse current = previews.preview(request.source(), user);
        if (!current.previewId().equals(request.previewId())) {
            throw new OpeningImportConflictException("Opening preview has changed", "STALE_OPENING_PREVIEW");
        }
        if (!current.valid()) throw new BusinessRuleException("Preview contains invalid rows", "INVALID_OPENING_SHEET");
        return current;
    }

    private Receipt find(UUID tenant, UUID key) {
        return jdbc.query("""
                select preview_id, posted_rows, request_hash from opening_imports where ecosystem_id = ? and import_key = ?
                """, (rs, index) -> new Receipt(new OpeningImportResult(key, rs.getString(1), rs.getInt(2)), rs.getString(3)),
                tenant, key).stream().findFirst().orElse(null);
    }

    private void postRows(UUID tenant, UUID key, UUID actor, List<Row> rows) {
        List<Object[]> movements = new ArrayList<>(rows.size());
        List<Object[]> links = new ArrayList<>(rows.size());
        Set<InventoryBalanceId> affected = rows.stream()
                .map(row -> new InventoryBalanceId(row.productId(), row.warehouseId())).collect(Collectors.toSet());
        for (Row row : rows) {
            UUID movementId = UUID.randomUUID();
            movements.add(new Object[] {movementId, tenant, row.productId(), row.baseQuantity(), row.warehouseId(), actor});
            links.add(new Object[] {tenant, key, row.rowNumber(), movementId});
        }
        jdbc.batchUpdate("""
                insert into stock_movements (id, ecosystem_id, product_id, qty, to_warehouse_id, user_id, type, note)
                values (?, ?, ?, ?, ?, ?, 'ADJUSTMENT', 'Opening stock')
                """, movements);
        jdbc.batchUpdate("""
                insert into opening_import_rows (ecosystem_id, import_key, row_number, movement_id) values (?, ?, ?, ?)
                """, links);
        for (InventoryBalanceId balance : affected) {
            balances.evictStockDisplay(tenant, balance.getProductId(), balance.getWarehouseId());
        }
    }

    private String requestHash(OpeningImportRequest request) {
        try {
            Columns columns = request.source().columns() == null ? Columns.DEFAULT : request.source().columns();
            byte[] data = json.writeValueAsBytes(List.of(request.previewId(), request.source().sheet(), columns));
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(data));
        } catch (NoSuchAlgorithmException | JsonProcessingException e) {
            throw new IllegalStateException("Cannot identify opening import", e);
        }
    }

    private record Receipt(OpeningImportResult result, String hash) {}

    public record Progress(UUID importKey, String previewId, String status, int postedRows, List<RowOutcome> rows) {}

    public record RowOutcome(int rowNumber, UUID movementId) {}
}
