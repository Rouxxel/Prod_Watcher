package com.prodwatch.api.service;

import java.time.Instant;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

import com.prodwatch.api.dto.transaction.ExternalSaleImport;
import com.prodwatch.api.dto.transaction.ExternalSaleImport.Reference;
import com.prodwatch.api.dto.transaction.TransactionCreate;
import com.prodwatch.api.dto.transaction.TransactionResponse;
import com.prodwatch.api.error.BusinessRuleException;
import com.prodwatch.api.error.ExternalSaleReferenceConflictException;
import com.prodwatch.api.error.ResourceNotFoundException;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.security.RoleChecker;
import com.prodwatch.api.security.TenantContext;

import jakarta.persistence.EntityManager;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ExternalSaleImportService {
    private final JdbcTemplate jdbc;
    private final EntityManager entities;
    private final PostingOperations posting;
    private final TransactionService transactions;

    public ExternalSaleImportService(JdbcTemplate jdbc, EntityManager entities,
            PostingOperations posting, TransactionService transactions) {
        this.jdbc = jdbc;
        this.entities = entities;
        this.posting = posting;
        this.transactions = transactions;
    }

    @Transactional
    public Reference recordSale(ExternalSaleImport.Sale input, CurrentUser user) {
        RoleChecker.requireAdmin(user);
        UUID workspace = TenantContext.requireEcosystemId(user);
        String hash = posting.fingerprint(input);
        Reference reference = new Reference(input.provider(), input.externalReference(), null, input.issuedAt(), null, null);
        if (!reserve(workspace, reference, Kind.SALE, hash)) {
            return find(workspace, input.provider(), input.externalReference()).orElseThrow().replay(Kind.SALE, hash);
        }

        UUID id = input.transactionId();
        if (id == null) {
            id = bookSale(input, user);
        } else {
            if (input.sale() != null || input.expectedChange() != null) {
                throw new BusinessRuleException("Supply either an existing transaction ID or sale details",
                        "EXTERNAL_SALE_INPUT_CONFLICT");
            }
            lockReceipt(workspace, id);
        }
        return bind(workspace, reference, Kind.SALE, id);
    }

    @Transactional
    public Reference recordCorrection(ExternalSaleImport.Correction input, CurrentUser user) {
        RoleChecker.requireAdmin(user);
        UUID workspace = TenantContext.requireEcosystemId(user);
        String hash = posting.fingerprint(input);
        Optional<SavedReference> existing = find(workspace, input.provider(), input.externalReference());
        if (existing.isPresent()) return existing.get().replay(Kind.CORRECTION, hash);

        if (input.externalReference().equals(input.originalExternalReference())) {
            throw new BusinessRuleException("The correction needs its own external reference",
                    "EXTERNAL_SALE_CORRECTION_REFERENCE");
        }
        UUID id = find(workspace, input.provider(), input.originalExternalReference())
                .filter(saved -> saved.kind() == Kind.SALE)
                .map(saved -> saved.reference().transactionId())
                .orElseThrow(() -> new ResourceNotFoundException("External original sale not found"));

        Reference reference = new Reference(input.provider(), input.externalReference(), null, input.issuedAt(),
                input.originalExternalReference(), input.type());
        if (!reserve(workspace, reference, Kind.CORRECTION, hash)) {
            return find(workspace, input.provider(), input.externalReference()).orElseThrow().replay(Kind.CORRECTION, hash);
        }
        lockReceipt(workspace, id);
        Reference result = bind(workspace, reference, Kind.CORRECTION, id);
        switch (input.type()) {
            case REFUND -> transactions.refund(id, user);
            case VOID -> transactions.voidTransaction(id, user);
        }
        return result;
    }

    private UUID bookSale(ExternalSaleImport.Sale input, CurrentUser user) {
        TransactionCreate sale = input.sale();
        if (sale == null || sale.currency() == null || sale.quoteToken() == null || sale.tenders() == null) {
            throw new BusinessRuleException("A new external sale requires a currency, current quote and tenders",
                    "EXTERNAL_SALE_DETAILS_REQUIRED");
        }
        TransactionResponse booked = posting.checkout(null, sale, user);
        var expected = input.expectedChange();
        var change = booked.change();
        boolean changeMatches = expected == null ? change == null
                : change != null && Objects.equals(expected.currency(), change.currency())
                        && expected.amount().compareTo(change.amount()) == 0;
        if (sale.subtotal().compareTo(booked.subtotal()) != 0 || sale.tax().compareTo(booked.tax()) != 0
                || sale.total().compareTo(booked.total()) != 0 || !changeMatches) {
            throw new BusinessRuleException("Issued sale totals or change do not match the amounts that would be booked",
                    "EXTERNAL_SALE_AMOUNTS_MISMATCH");
        }
        entities.flush();
        return booked.id();
    }

    private void lockReceipt(UUID workspace, UUID id) {
        if (jdbc.queryForList("""
                SELECT id FROM transactions WHERE ecosystem_id = ? AND id = ? FOR UPDATE
                """, UUID.class, workspace, id).isEmpty()) {
            throw new ResourceNotFoundException("Transaction not found");
        }
    }

    private boolean reserve(UUID workspace, Reference reference, Kind kind, String hash) {
        // Concurrent attempts with the same external identity wait here for the first transaction.
        return jdbc.update("""
                INSERT INTO external_sale_references
                    (ecosystem_id, provider, external_reference, kind, issued_at,
                     original_external_reference, correction_type, request_hash)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING
                """, workspace, reference.provider(), reference.externalReference(), kind.name(),
                reference.issuedAt() == null ? null : reference.issuedAt().toString(),
                reference.originalExternalReference(),
                reference.correctionType() == null ? null : reference.correctionType().name(), hash) == 1;
    }

    private Reference bind(UUID workspace, Reference reference, Kind kind, UUID id) {
        // Existing receipts are row-locked and newly posted receipts are private to this transaction.
        if (Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM external_sale_references
                    WHERE ecosystem_id = ? AND transaction_id = ? AND kind = ?)
                """, Boolean.class, workspace, id, kind.name()))) {
            throw new ExternalSaleReferenceConflictException("The receipt is already linked to a different external reference");
        }
        jdbc.update("""
                UPDATE external_sale_references SET transaction_id = ?
                WHERE ecosystem_id = ? AND provider = ? AND external_reference = ?
                """, id, workspace, reference.provider(), reference.externalReference());
        return new Reference(reference.provider(), reference.externalReference(), id,
                reference.issuedAt(), reference.originalExternalReference(), reference.correctionType());
    }

    private Optional<SavedReference> find(UUID workspace, String provider, String reference) {
        return jdbc.query("""
                SELECT kind, issued_at, transaction_id, original_external_reference, correction_type, request_hash
                FROM external_sale_references
                WHERE ecosystem_id = ? AND provider = ? AND external_reference = ?
                """, (rs, row) -> {
                    String issuedAt = rs.getString("issued_at");
                    String correctionType = rs.getString("correction_type");
                    return new SavedReference(Kind.valueOf(rs.getString("kind")), rs.getString("request_hash"),
                            new Reference(provider, reference, rs.getObject("transaction_id", UUID.class),
                                    issuedAt == null ? null : Instant.parse(issuedAt), rs.getString("original_external_reference"),
                                    correctionType == null ? null : ExternalSaleImport.CorrectionType.valueOf(correctionType)));
                }, workspace, provider, reference).stream().findFirst();
    }

    private enum Kind { SALE, CORRECTION }

    private record SavedReference(Kind kind, String requestHash, Reference reference) {
        Reference replay(Kind expectedKind, String expectedHash) {
            if (kind != expectedKind || !requestHash.equals(expectedHash)) {
                throw new ExternalSaleReferenceConflictException("The external reference is already used for a different request");
            }
            return reference;
        }
    }
}
