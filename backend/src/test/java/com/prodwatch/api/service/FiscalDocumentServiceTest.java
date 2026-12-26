package com.prodwatch.api.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;

import com.prodwatch.api.dto.fiscal.FiscalIssuance.Artifact;
import com.prodwatch.api.dto.fiscal.FiscalIssuance.Found;
import com.prodwatch.api.dto.fiscal.FiscalIssuance.Kind;
import com.prodwatch.api.dto.fiscal.FiscalIssuance.Lookup;
import com.prodwatch.api.dto.fiscal.FiscalIssuance.Missing;
import com.prodwatch.api.dto.fiscal.FiscalIssuance.Operation;
import com.prodwatch.api.dto.fiscal.FiscalIssuance.Provider;
import com.prodwatch.api.dto.fiscal.FiscalIssuance.State;
import com.prodwatch.api.dto.fiscal.FiscalIssuance.Status;
import com.prodwatch.api.dto.fiscal.FiscalIssuance.UncertainOutcome;
import com.prodwatch.api.entity.AppRole;
import com.prodwatch.api.entity.Profile;
import com.prodwatch.api.entity.Transaction;
import com.prodwatch.api.entity.TransactionLineItem;
import com.prodwatch.api.error.BusinessRuleException;
import com.prodwatch.api.error.ResourceNotFoundException;
import com.prodwatch.api.repository.EcosystemRepository;
import com.prodwatch.api.repository.ProfileRepository;
import com.prodwatch.api.repository.TransactionRepository;
import com.prodwatch.api.repository.WarehouseRepository;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.support.TestFixtures;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;

@SpringBootTest
@ActiveProfiles("test")
class FiscalDocumentServiceTest {
    @Autowired FiscalDocumentService fiscal;
    @Autowired TransactionRepository transactions;
    @Autowired EcosystemRepository ecosystems;
    @Autowired ProfileRepository profiles;
    @Autowired WarehouseRepository warehouses;
    @Autowired JdbcTemplate jdbc;

    private static final byte[] PAYLOAD = {0, 1, -1, 127};

    private CurrentUser cashier;
    private Profile profile;
    private UUID sale;
    private SyntheticProvider provider;

    @BeforeEach
    void seedCommittedSale() {
        UUID actor = UUID.randomUUID();
        profile = TestFixtures.saveProfile(profiles, ecosystems, actor, actor + "@test.local", "Fiscal Fixture", true);
        cashier = TestFixtures.currentUser(actor, AppRole.admin);
        sale = newSale();
        provider = new SyntheticProvider();
    }

    @Test
    void reconcilesAfterProviderAcceptsButResponseTimesOutAndReprintsOriginal() {
        provider.timeoutAfterAcceptance = true;
        State pending = issueSale();
        assertThat(pending.status()).isEqualTo(Status.PENDING_RECONCILIATION);
        assertThat(provider.accepted).containsKey(pending.operationId());
        assertThatThrownBy(() -> fiscal.reprint(pending.operationId(), cashier))
                .isInstanceOf(ResourceNotFoundException.class);

        provider.lookupUnavailable = true;
        assertThat(issueSale()).isEqualTo(pending);
        assertThat(fiscal.reconcile(pending.operationId(), cashier, provider)).isEqualTo(pending);
        assertThat(provider.submissions.get()).isEqualTo(1);
        provider.lookupUnavailable = false;

        jdbc.update("update profiles set language = 'en' where id = ?", cashier.getUserId());
        State reconciled = fiscal.reconcile(pending.operationId(), cashier, provider);
        assertThat(reconciled).isEqualTo(new State(pending.operationId(), Status.ISSUED));
        assertThat(issueSale()).isEqualTo(reconciled);
        assertThat(provider.submissions.get()).isEqualTo(1);
        assertThat(provider.lookups.get()).isEqualTo(4);

        var original = fiscal.reprint(pending.operationId(), cashier);
        byte[] received = original.artifact().bytes();
        received[0] = 0;
        var reprint = fiscal.reprint(pending.operationId(), cashier);
        assertThat(reprint.language()).isEqualTo("es");
        assertThat(reprint.artifact().providerReference()).isEqualTo("synthetic:" + pending.operationId());
        assertThat(reprint.artifact().mediaType()).isEqualTo("application/octet-stream");
        assertThat(reprint.artifact().bytes()).containsExactly(provider.accepted.get(pending.operationId()).bytes());
        assertThat(reprint.artifact().bytes()).startsWith((byte) 'e', (byte) 's');
        assertThatThrownBy(() -> fiscal.issue(sale, Kind.SALE, null, "en", PAYLOAD, cashier, provider))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        error -> assertThat(error.getCode()).isEqualTo("FISCAL_REQUEST_CHANGED"));
    }

    @Test
    void concurrentRetriesAfterTimeoutSubmitOnceAndReturnOneDocument() throws Exception {
        provider.timeoutAfterAcceptance = true;
        provider.submitStarted = new CountDownLatch(1);
        provider.allowSubmit = new CountDownLatch(1);
        CountDownLatch secondStarted = new CountDownLatch(1);
        ExecutorService workers = Executors.newFixedThreadPool(2);
        try {
            var first = workers.submit(this::issueSale);
            assertThat(provider.submitStarted.await(10, TimeUnit.SECONDS)).isTrue();
            var second = workers.submit(() -> {
                secondStarted.countDown();
                return issueSale();
            });
            assertThat(secondStarted.await(10, TimeUnit.SECONDS)).isTrue();
            assertThatThrownBy(() -> second.get(250, TimeUnit.MILLISECONDS)).isInstanceOf(TimeoutException.class);
            provider.allowSubmit.countDown();
            State firstState = first.get(10, TimeUnit.SECONDS);
            assertThat(firstState.status()).isEqualTo(Status.PENDING_RECONCILIATION);
            assertThat(second.get(10, TimeUnit.SECONDS)).isEqualTo(new State(firstState.operationId(), Status.ISSUED));
            assertThat(provider.submissions.get()).isEqualTo(1);
            assertThat(provider.lookups.get()).isEqualTo(2);
            assertThat(jdbc.queryForObject("select count(*) from fiscal_documents where transaction_id = ?",
                    Integer.class, sale)).isEqualTo(1);
        } finally {
            provider.allowSubmit.countDown();
            workers.shutdownNow();
        }
    }

    @Test
    void doesNotSubmitWhileLookupIsUncertainAndReusesIdentityWhenRetryIsSafe() {
        provider.lookupUnavailable = true;
        State pending = issueSale();
        assertThat(pending.status()).isEqualTo(Status.PENDING_RECONCILIATION);
        assertThat(provider.submissions.get()).isZero();
        provider.lookupUnavailable = false;

        assertThat(fiscal.reconcile(pending.operationId(), cashier, provider)).isEqualTo(pending);
        assertThat(provider.submissions.get()).isZero();
        assertThat(issueSale()).isEqualTo(new State(pending.operationId(), Status.ISSUED));
        assertThat(provider.submissions.get()).isEqualTo(1);
    }

    @Test
    void retainsCorrectionLinkAndRejectsDocumentsFromOtherSalesAndWorkspaces() {
        UUID original = issueSale().operationId();
        UUID otherSale = newSale();
        var other = TestFixtures.currentUser(UUID.randomUUID(), UUID.randomUUID(), AppRole.admin);
        assertThatThrownBy(() -> fiscal.issue(otherSale, Kind.CORRECTION, original, "es", PAYLOAD, cashier, provider))
                .isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(() -> fiscal.issue(sale, Kind.CORRECTION, original, "es", PAYLOAD, other, provider))
                .isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(() -> fiscal.reconcile(original, other, provider)).isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(() -> fiscal.reprint(original, other)).isInstanceOf(ResourceNotFoundException.class);

        assertThatThrownBy(() -> jdbc.update("""
                insert into fiscal_issuance_requests
                    (id, ecosystem_id, transaction_id, provider, kind, original_operation_id, language, payload)
                values (?, ?, ?, ?, 'CORRECTION', ?, 'es', ?)
                """, UUID.randomUUID(), cashier.getEcosystemId(), otherSale, provider.id(), original, PAYLOAD))
                .isInstanceOf(DataIntegrityViolationException.class);

        State correction = fiscal.issue(sale, Kind.CORRECTION, original, "en", PAYLOAD, cashier, provider);
        assertThat(correction.status()).isEqualTo(Status.ISSUED);
        var document = fiscal.reprint(correction.operationId(), cashier);
        assertThat(document.originalOperationId()).isEqualTo(original);
        assertThat(document.kind()).isEqualTo(Kind.CORRECTION);
        assertThat(document.language()).isEqualTo("en");
        assertThat(fiscal.reprint(original, cashier).language()).isEqualTo("es");
        assertThat(fiscal.issue(sale, Kind.CORRECTION, original, "en", PAYLOAD, cashier, provider))
                .isEqualTo(correction);
        assertThat(provider.submissions.get()).isEqualTo(2);
    }

    @Test
    void reprintRequiresCurrentAccessToAllSaleSites() {
        UUID first = TestFixtures.saveWarehouse(warehouses, ecosystems, "Fiscal fixture first", "Site").getId();
        UUID second = TestFixtures.saveWarehouse(warehouses, ecosystems, "Fiscal fixture second", "Site").getId();
        var items = List.of(lineAt(first), lineAt(second));
        sale = transactions.saveAndFlush(Transaction.create(items, BigDecimal.TEN, BigDecimal.ONE,
                BigDecimal.valueOf(11), profile, "EUR", null)).getId();
        UUID operation = issueSale().operationId();
        CurrentUser employee = TestFixtures.currentUser(cashier.getUserId(), AppRole.cashier);
        assignSite(employee, first);
        assertThatThrownBy(() -> fiscal.reprint(operation, employee)).isInstanceOf(ResourceNotFoundException.class);
        assignSite(employee, second);
        assertThat(fiscal.reprint(operation, employee).operationId()).isEqualTo(operation);
        jdbc.update("delete from warehouse_assignments where user_id = ? and warehouse_id = ?",
                employee.getUserId(), second);
        assertThatThrownBy(() -> fiscal.reprint(operation, employee)).isInstanceOf(ResourceNotFoundException.class);
    }

    private void assignSite(CurrentUser employee, UUID site) {
        jdbc.update("insert into warehouse_assignments (ecosystem_id, user_id, warehouse_id) values (?, ?, ?)",
                employee.getEcosystemId(), employee.getUserId(), site);
    }

    private static TransactionLineItem lineAt(UUID site) {
        return new TransactionLineItem(UUID.randomUUID(), "Fiscal fixture line", "FIX", BigDecimal.ONE,
                BigDecimal.valueOf(5), site, null);
    }

    private UUID newSale() {
        return transactions.saveAndFlush(Transaction.create(List.of(), BigDecimal.TEN, BigDecimal.ONE,
                BigDecimal.valueOf(11), profile, "EUR", null)).getId();
    }

    private State issueSale() {
        return fiscal.issue(sale, Kind.SALE, null, "es", PAYLOAD, cashier, provider);
    }

    private static final class SyntheticProvider implements Provider {
        private final Map<UUID, Artifact> accepted = new ConcurrentHashMap<>();
        private final AtomicInteger lookups = new AtomicInteger();
        private final AtomicInteger submissions = new AtomicInteger();
        private boolean timeoutAfterAcceptance;
        private boolean lookupUnavailable;
        private CountDownLatch submitStarted;
        private CountDownLatch allowSubmit;

        @Override
        public String id() {
            return "test-fixture";
        }

        @Override
        public Lookup lookup(UUID operationId) {
            lookups.incrementAndGet();
            if (lookupUnavailable) return Missing.UNKNOWN;
            Artifact artifact = accepted.get(operationId);
            return artifact == null ? Missing.SAFE_TO_SUBMIT : new Found(artifact);
        }

        @Override
        public Artifact submit(Operation operation) throws UncertainOutcome {
            submissions.incrementAndGet();
            if (submitStarted != null) {
                submitStarted.countDown();
                try {
                    if (!allowSubmit.await(10, TimeUnit.SECONDS)) throw new AssertionError("Submit fixture timed out");
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    throw new AssertionError(interrupted);
                }
            }
            Artifact result = accepted.computeIfAbsent(operation.operationId(), id -> {
                byte[] prefix = operation.language().getBytes(StandardCharsets.UTF_8);
                byte[] payload = operation.payload();
                byte[] bytes = new byte[prefix.length + payload.length];
                System.arraycopy(prefix, 0, bytes, 0, prefix.length);
                System.arraycopy(payload, 0, bytes, prefix.length, payload.length);
                return new Artifact("synthetic:" + id, "application/octet-stream", bytes);
            });
            if (timeoutAfterAcceptance) throw new UncertainOutcome();
            return result;
        }
    }
}
