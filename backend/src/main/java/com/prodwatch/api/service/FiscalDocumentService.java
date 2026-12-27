package com.prodwatch.api.service;

import java.util.Arrays;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

import com.prodwatch.api.dto.fiscal.FiscalIssuance.Artifact;
import com.prodwatch.api.dto.fiscal.FiscalIssuance.Document;
import com.prodwatch.api.dto.fiscal.FiscalIssuance.DocumentSummary;
import com.prodwatch.api.dto.fiscal.FiscalIssuance.Found;
import com.prodwatch.api.dto.fiscal.FiscalIssuance.Kind;
import com.prodwatch.api.dto.fiscal.FiscalIssuance.Lookup;
import com.prodwatch.api.dto.fiscal.FiscalIssuance.Missing;
import com.prodwatch.api.dto.fiscal.FiscalIssuance.Operation;
import com.prodwatch.api.dto.fiscal.FiscalIssuance.Provider;
import com.prodwatch.api.dto.fiscal.FiscalIssuance.State;
import com.prodwatch.api.dto.fiscal.FiscalIssuance.Status;
import com.prodwatch.api.dto.fiscal.FiscalIssuance.UncertainOutcome;
import com.prodwatch.api.error.BusinessRuleException;
import com.prodwatch.api.error.ResourceNotFoundException;
import com.prodwatch.api.repository.TransactionRepository;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.security.TenantContext;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class FiscalDocumentService {
    private static final RowMapper<StoredRequest> REQUEST = (rs, row) -> new StoredRequest(
            rs.getString("provider"), new Operation(
                    rs.getObject("id", UUID.class), rs.getObject("ecosystem_id", UUID.class),
                    rs.getObject("transaction_id", UUID.class), Kind.valueOf(rs.getString("kind")),
                    rs.getObject("original_operation_id", UUID.class), rs.getString("language"),
                    rs.getBytes("payload")));

    private final JdbcTemplate jdbc;
    private final TransactionRepository sales;
    private final WarehouseAccess access;
    private final TransactionTemplate transactions;

    public FiscalDocumentService(JdbcTemplate jdbc, TransactionRepository sales, WarehouseAccess access,
            PlatformTransactionManager transactionManager) {
        this.jdbc = jdbc;
        this.sales = sales;
        this.access = access;
        this.transactions = new TransactionTemplate(transactionManager);
        this.transactions.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
    }

    // Call after the sale's database transaction commits. The identity must commit before provider I/O.
    @Transactional(propagation = Propagation.NEVER)
    public State issue(UUID transactionId, Kind kind, UUID originalOperationId, String language,
            byte[] payload, CurrentUser user, Provider provider) {
        String providerId = provider.id();
        validateRequest(transactionId, kind, originalOperationId, language, payload, providerId);
        UUID workspace = TenantContext.requireEcosystemId(user);
        Operation candidate = new Operation(UUID.randomUUID(), workspace, transactionId, kind,
                originalOperationId, language, payload);
        UUID operationId = transactions.execute(tx -> reserve(candidate, user, providerId));
        return transactions.execute(tx -> advance(workspace, operationId, user, provider, true));
    }

    @Transactional(propagation = Propagation.NEVER)
    public State reconcile(UUID operationId, CurrentUser user, Provider provider) {
        UUID workspace = TenantContext.requireEcosystemId(user);
        return transactions.execute(tx -> advance(workspace, operationId, user, provider, false));
    }

    @Transactional(readOnly = true)
    public List<DocumentSummary> list(UUID transactionId, CurrentUser user) {
        UUID workspace = TenantContext.requireEcosystemId(user);
        requireVisibleSale(workspace, transactionId, user);
        return jdbc.query("""
                select r.id, r.kind, r.language, r.original_operation_id, d.provider_reference
                from fiscal_issuance_requests r
                left join fiscal_documents d on d.ecosystem_id = r.ecosystem_id
                    and d.transaction_id = r.transaction_id and d.operation_id = r.id
                where r.ecosystem_id = ? and r.transaction_id = ?
                order by case when r.kind = 'SALE' then 0 else 1 end
                """, (rs, row) -> {
                    String reference = rs.getString("provider_reference");
                    return new DocumentSummary(rs.getObject("id", UUID.class), Kind.valueOf(rs.getString("kind")),
                            reference == null ? Status.PENDING_RECONCILIATION : Status.ISSUED,
                            rs.getString("language"), rs.getObject("original_operation_id", UUID.class), reference);
                }, workspace, transactionId);
    }

    @Transactional(readOnly = true)
    public Document reprint(UUID operationId, CurrentUser user) {
        UUID workspace = TenantContext.requireEcosystemId(user);
        return reprint(request(workspace, operationId, false), user);
    }

    @Transactional(readOnly = true)
    public Document reprint(UUID transactionId, UUID operationId, CurrentUser user) {
        UUID workspace = TenantContext.requireEcosystemId(user);
        StoredRequest request = request(workspace, operationId, false);
        if (!request.operation().transactionId().equals(transactionId)) throw notFound();
        return reprint(request, user);
    }

    private Document reprint(StoredRequest request, CurrentUser user) {
        Operation operation = request.operation();
        UUID workspace = operation.ecosystemId();
        requireVisibleSale(workspace, operation.transactionId(), user);
        Artifact artifact = artifact(workspace, operation.operationId()).orElseThrow(FiscalDocumentService::notFound);
        return new Document(operation.operationId(), operation.transactionId(), operation.kind(),
                operation.originalOperationId(), request.provider(), operation.language(), artifact);
    }

    private UUID reserve(Operation candidate, CurrentUser user, String provider) {
        UUID workspace = candidate.ecosystemId();
        UUID sale = candidate.transactionId();
        requireVisibleSale(workspace, sale, user);
        // Lock the sale while establishing its one operation for this kind.
        if (jdbc.queryForList("select id from transactions where ecosystem_id = ? and id = ? for update",
                UUID.class, workspace, sale).isEmpty()) throw notFound();
        List<StoredRequest> previous = jdbc.query("""
                select * from fiscal_issuance_requests
                where ecosystem_id = ? and transaction_id = ? and kind = ?
                """, REQUEST, workspace, sale, candidate.kind().name());
        if (!previous.isEmpty()) {
            StoredRequest stored = previous.get(0);
            Operation old = stored.operation();
            if (!stored.provider().equals(provider) || !old.language().equals(candidate.language())
                    || !Objects.equals(old.originalOperationId(), candidate.originalOperationId())
                    || !Arrays.equals(old.payload(), candidate.payload())) {
                throw new BusinessRuleException("Fiscal issuance request has changed", "FISCAL_REQUEST_CHANGED");
            }
            return old.operationId();
        }
        if (candidate.kind() == Kind.CORRECTION) {
            StoredRequest original = request(workspace, candidate.originalOperationId(), false);
            if (!original.operation().transactionId().equals(sale) || original.operation().kind() != Kind.SALE
                    || !original.provider().equals(provider)
                    || artifact(workspace, candidate.originalOperationId()).isEmpty()) {
                throw notFound();
            }
        }
        jdbc.update("""
                insert into fiscal_issuance_requests
                    (id, ecosystem_id, transaction_id, provider, kind, original_operation_id, language, payload)
                values (?, ?, ?, ?, ?, ?, ?, ?)
                """, candidate.operationId(), workspace, sale, provider, candidate.kind().name(),
                candidate.originalOperationId(), candidate.language(), candidate.payload());
        return candidate.operationId();
    }

    private State advance(UUID workspace, UUID operationId, CurrentUser user, Provider provider, boolean submit) {
        StoredRequest stored = request(workspace, operationId, true);
        Operation operation = stored.operation();
        requireVisibleSale(workspace, operation.transactionId(), user);
        if (!stored.provider().equals(provider.id())) {
            throw new BusinessRuleException("Fiscal provider does not match the stored route", "FISCAL_ROUTE_CHANGED");
        }
        if (artifact(workspace, operationId).isPresent()) return new State(operationId, Status.ISSUED);

        // Keep the request lock across bounded provider calls so concurrent retries cannot submit together.
        Artifact result;
        try {
            Lookup lookup = provider.lookup(operationId);
            if (lookup instanceof Found found) {
                result = found.artifact();
            } else if (submit && lookup == Missing.SAFE_TO_SUBMIT) {
                result = Objects.requireNonNull(provider.submit(operation));
            } else {
                return new State(operationId, Status.PENDING_RECONCILIATION);
            }
        } catch (UncertainOutcome uncertain) {
            return new State(operationId, Status.PENDING_RECONCILIATION);
        }
        jdbc.update("""
                insert into fiscal_documents
                    (operation_id, ecosystem_id, transaction_id, provider_reference, media_type, artifact)
                values (?, ?, ?, ?, ?, ?)
                """, operationId, workspace, operation.transactionId(), result.providerReference(),
                result.mediaType(), result.bytes());
        return new State(operationId, Status.ISSUED);
    }

    private StoredRequest request(UUID workspace, UUID operationId, boolean lock) {
        String sql = "select * from fiscal_issuance_requests where ecosystem_id = ? and id = ?";
        return jdbc.query(lock ? sql + " for update" : sql, REQUEST, workspace, operationId)
                .stream().findFirst().orElseThrow(FiscalDocumentService::notFound);
    }

    private Optional<Artifact> artifact(UUID workspace, UUID operationId) {
        return jdbc.query("""
                select provider_reference, media_type, artifact from fiscal_documents
                where ecosystem_id = ? and operation_id = ?
                """, (rs, row) -> new Artifact(rs.getString("provider_reference"), rs.getString("media_type"),
                rs.getBytes("artifact")), workspace, operationId).stream().findFirst();
    }

    private void requireVisibleSale(UUID workspace, UUID transactionId, CurrentUser user) {
        var sale = sales.findByIdAndEcosystem_Id(transactionId, workspace)
                .orElseThrow(FiscalDocumentService::notFound);
        var scope = access.forUser(user);
        if (!scope.workspaceWide()
                && (sale.getItems().isEmpty() || sale.getItems().stream().anyMatch(i -> !scope.allows(i.warehouseId())))) {
            throw notFound();
        }
    }

    private static void validateRequest(UUID sale, Kind kind, UUID original, String language,
            byte[] payload, String provider) {
        if (sale == null || kind == null || (kind == Kind.CORRECTION) != (original != null)
                || language == null || language.isBlank() || language.length() > 64
                || provider == null || provider.isBlank() || provider.length() > 120
                || payload == null || payload.length == 0) {
            throw new BusinessRuleException("Invalid fiscal issuance request", "INVALID_FISCAL_REQUEST");
        }
    }

    private static ResourceNotFoundException notFound() {
        return new ResourceNotFoundException("Fiscal document or sale not found");
    }

    private record StoredRequest(String provider, Operation operation) {}
}
