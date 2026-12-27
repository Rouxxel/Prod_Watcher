package com.prodwatch.api.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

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
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class FiscalDocumentServiceTest {
    @Autowired FiscalDocumentService fiscal;
    @Autowired TransactionRepository transactions;
    @Autowired EcosystemRepository ecosystems;
    @Autowired ProfileRepository profiles;
    @Autowired WarehouseRepository warehouses;
    @Autowired JdbcTemplate jdbc;
    @Autowired MockMvc mvc;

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

    @Test
    void readsFiscalStatusAndDownloadsTheUnchangedDocumentWithoutContactingTheProvider() throws Exception {
        String path = documentsPath(sale);
        var admin = authentication(asAuthentication(cashier));
        mvc.perform(fiscalGet(path).with(admin)).andExpect(status().isOk()).andExpect(content().json("[]"));

        provider.timeoutAfterAcceptance = true;
        provider.mediaType = "application/pdf";
        State original = issueSale();
        String originalPath = path + "/" + original.operationId() + "/reprint";
        mvc.perform(fiscalGet(path).with(admin))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$[0].status").value("PENDING_RECONCILIATION"))
                .andExpect(jsonPath("$[0].providerReference").doesNotExist());
        mvc.perform(fiscalGet(originalPath).with(admin)).andExpect(status().isNotFound());
        assertThat(provider.lookups.get()).isEqualTo(1);
        assertThat(provider.submissions.get()).isEqualTo(1);

        fiscal.reconcile(original.operationId(), cashier, provider);
        provider.timeoutAfterAcceptance = false;
        State correction = fiscal.issue(sale, Kind.CORRECTION, original.operationId(), "en", PAYLOAD, cashier, provider);
        jdbc.update("update profiles set language = 'en' where id = ?", cashier.getUserId());
        int lookups = provider.lookups.get();
        int submissions = provider.submissions.get();

        mvc.perform(fiscalGet(path).with(admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].kind").value("SALE"))
                .andExpect(jsonPath("$[0].language").value("es"))
                .andExpect(jsonPath("$[0].status").value("ISSUED"))
                .andExpect(jsonPath("$[1].kind").value("CORRECTION"))
                .andExpect(jsonPath("$[1].originalOperationId").value(original.operationId().toString()));
        mvc.perform(fiscalGet(originalPath).with(admin))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().string("Content-Disposition",
                        "attachment; filename=\"fiscal-document-" + original.operationId() + ".pdf\""))
                .andExpect(content().contentType("application/pdf"))
                .andExpect(content().bytes(provider.accepted.get(original.operationId()).bytes()));
        mvc.perform(fiscalGet(documentsPath(newSale()) + "/" + original.operationId() + "/reprint").with(admin))
                .andExpect(status().isNotFound());

        assertThat(provider.lookups.get()).isEqualTo(lookups);
        assertThat(provider.submissions.get()).isEqualTo(submissions);
        assertThat(jdbc.queryForObject("select count(*) from fiscal_documents where transaction_id = ?",
                Integer.class, sale)).isEqualTo(2);
        assertThat(jdbc.queryForObject("select count(*) from stock_movements where ecosystem_id = ?",
                Integer.class, cashier.getEcosystemId())).isZero();
    }

    @Test
    void fiscalReadsRequireTheSameWorkspaceAndEverySaleSite() throws Exception {
        UUID first = TestFixtures.saveWarehouse(warehouses, ecosystems, "Fiscal list first", "Site").getId();
        UUID second = TestFixtures.saveWarehouse(warehouses, ecosystems, "Fiscal list second", "Site").getId();
        sale = transactions.saveAndFlush(Transaction.create(List.of(lineAt(first), lineAt(second)),
                BigDecimal.TEN, BigDecimal.ONE, BigDecimal.valueOf(11), profile, "EUR", null)).getId();
        UUID operation = issueSale().operationId();
        String path = documentsPath(sale);
        String reprint = path + "/" + operation + "/reprint";
        var outsider = TestFixtures.currentUser(UUID.randomUUID(), UUID.randomUUID(), AppRole.admin);
        mvc.perform(fiscalGet(path).with(authentication(asAuthentication(outsider)))).andExpect(status().isNotFound());
        mvc.perform(fiscalGet(reprint).with(authentication(asAuthentication(outsider)))).andExpect(status().isNotFound());

        var employee = TestFixtures.currentUser(cashier.getUserId(), AppRole.cashier);
        var employeeAuth = authentication(asAuthentication(employee));
        assignSite(employee, first);
        mvc.perform(fiscalGet(path).with(employeeAuth)).andExpect(status().isNotFound());
        mvc.perform(fiscalGet(reprint).with(employeeAuth)).andExpect(status().isNotFound());
        assignSite(employee, second);
        mvc.perform(fiscalGet(path).with(employeeAuth)).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].operationId").value(operation.toString()));
        mvc.perform(fiscalGet(reprint).with(employeeAuth)).andExpect(status().isOk())
                .andExpect(content().contentType("application/octet-stream"));
    }

    private static MockHttpServletRequestBuilder fiscalGet(String path) {
        // Keep this fixture's requests in their own bucket in the shared MockMvc context.
        return get(path).with(request -> {
            request.setRemoteAddr("192.0.2.80");
            return request;
        });
    }

    private static UsernamePasswordAuthenticationToken asAuthentication(CurrentUser actor) {
        return new UsernamePasswordAuthenticationToken(actor, null, actor.getAuthorities());
    }

    private static String documentsPath(UUID transactionId) {
        return "/api/v1/transactions/" + transactionId + "/fiscal-documents";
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
        private String mediaType = "application/octet-stream";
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
                return new Artifact("synthetic:" + id, mediaType, bytes);
            });
            if (timeoutAfterAcceptance) throw new UncertainOutcome();
            return result;
        }
    }
}
