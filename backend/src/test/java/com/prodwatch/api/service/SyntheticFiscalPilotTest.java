package com.prodwatch.api.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import com.prodwatch.api.dto.fiscal.FiscalIssuance.Artifact;
import com.prodwatch.api.dto.fiscal.FiscalIssuance.Found;
import com.prodwatch.api.dto.fiscal.FiscalIssuance.Kind;
import com.prodwatch.api.dto.fiscal.FiscalIssuance.Lookup;
import com.prodwatch.api.dto.fiscal.FiscalIssuance.Missing;
import com.prodwatch.api.dto.fiscal.FiscalIssuance.Operation;
import com.prodwatch.api.dto.fiscal.FiscalIssuance.Provider;
import com.prodwatch.api.dto.fiscal.FiscalIssuance.Status;
import com.prodwatch.api.dto.fiscal.FiscalIssuance.UncertainOutcome;
import com.prodwatch.api.dto.movement.StockMovementCreate;
import com.prodwatch.api.dto.reports.SettlementReport;
import com.prodwatch.api.dto.settings.ExchangeRate;
import com.prodwatch.api.dto.settings.TenderExchangePolicy;
import com.prodwatch.api.dto.transaction.CartItemDto;
import com.prodwatch.api.dto.transaction.ExternalSaleImport;
import com.prodwatch.api.dto.transaction.ExternalSaleImport.CorrectionType;
import com.prodwatch.api.dto.transaction.QuoteRequest;
import com.prodwatch.api.dto.transaction.SalePayment.Input;
import com.prodwatch.api.dto.transaction.SalePayment.Method;
import com.prodwatch.api.dto.transaction.TransactionCreate;
import com.prodwatch.api.entity.AppRole;
import com.prodwatch.api.entity.Ecosystem;
import com.prodwatch.api.entity.Product;
import com.prodwatch.api.entity.Profile;
import com.prodwatch.api.entity.StockMovementType;
import com.prodwatch.api.entity.WorkspaceSettings;
import com.prodwatch.api.repository.AuditEntryRepository;
import com.prodwatch.api.repository.EcosystemRepository;
import com.prodwatch.api.repository.ProductRepository;
import com.prodwatch.api.repository.ProfileRepository;
import com.prodwatch.api.repository.WarehouseRepository;
import com.prodwatch.api.repository.WorkspaceSettingsRepository;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.support.TestFixtures;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class SyntheticFiscalPilotTest {
    @Autowired EcosystemRepository ecosystems;
    @Autowired ProfileRepository profiles;
    @Autowired WarehouseRepository warehouses;
    @Autowired WorkspaceSettingsRepository settings;
    @Autowired ProductRepository products;
    @Autowired AuditEntryRepository audits;
    @Autowired StockMovementService movements;
    @Autowired InventoryBalanceService inventory;
    @Autowired TransactionService transactions;
    @Autowired ExternalSaleImportService externalSales;
    @Autowired SettlementReportService settlement;
    @Autowired FiscalDocumentService fiscal;
    @Autowired JdbcTemplate jdbc;
    @Autowired MockMvc mvc;

    @Test
    void berlinReconcilesAnImportedEurSaleAndRefundWithItsOriginalDocument() throws Exception {
        exercisePilot(new Pilot("Berlin", "DE", "Europe/Berlin", "de-DE", "EUR", "0.19", "1.90", "11.90",
                "SYNTHETIC-DE-TILL", "SYNTHETIC-DE-SALE-001", "SYNTHETIC-DE-REFUND-001", "192.0.2.91",
                CorrectionType.REFUND, List.of(new Input(Method.CARD, "EUR", money("11.90"), null)), null,
                List.of(new TenderTotal("EUR", "CARD", "11.90", "0.00", "11.90"))));
    }

    @Test
    void caracasReconcilesSplitTenderAndVoidWithItsOriginalDocument() throws Exception {
        var rate = new ExchangeRate("USD", "VES", money("50"), "Synthetic Caracas rate", Instant.now().minusSeconds(60));
        exercisePilot(new Pilot("Caracas", "VE", "America/Caracas", "es-VE", "USD", "0.075", "0.75", "10.75",
                "SYNTHETIC-VE-TILL", "SYNTHETIC-VE-SALE-001", "SYNTHETIC-VE-VOID-001", "192.0.2.92",
                CorrectionType.VOID, List.of(new Input(Method.CARD, "USD", money("4.00"), null),
                        new Input(Method.CASH, "VES", money("387.50"), rate)),
                new ExternalSaleImport.ExpectedChange("VES", money("50.00")),
                List.of(new TenderTotal("USD", "CARD", "4.00", "0.00", "4.00"),
                        new TenderTotal("VES", "CASH", "387.50", "50.00", "337.50"))));
    }

    private void exercisePilot(Pilot pilot) throws Exception {
        var workspace = seedWorkspace(pilot);
        CurrentUser actor = workspace.actor();
        var provider = new SyntheticTill(pilot);
        var priced = transactions.quote(new QuoteRequest(List.of(new QuoteRequest.Line(
                workspace.productId(), BigDecimal.ONE, workspace.warehouseId()))), actor);
        assertThat(priced.subtotal()).isEqualByComparingTo("10.00");
        assertThat(priced.tax()).isEqualByComparingTo(pilot.tax());
        assertThat(priced.total()).isEqualByComparingTo(pilot.total());
        assertThat(priced.currency()).isEqualTo(pilot.currency());

        var item = new CartItemDto(workspace.productId(), "Synthetic item", "SYNTH-ITEM", 1,
                money("10.00"), workspace.warehouseId());
        String changeCurrency = pilot.change() == null ? null : pilot.change().currency();
        var sale = new TransactionCreate(List.of(item), money("10.00"), money(pilot.tax()), money(pilot.total()),
                pilot.currency(), priced.quoteToken(), pilot.tenders(), changeCurrency);
        Instant sourceTime = Instant.now().minus(3, ChronoUnit.DAYS);
        var externalSale = new ExternalSaleImport.Sale(pilot.till(), pilot.originalNumber(), sourceTime, null, sale,
                pilot.change());
        var original = externalSales.recordSale(externalSale, actor);
        UUID transactionId = original.transactionId();
        assertThat(original.externalReference()).isEqualTo(pilot.originalNumber());
        assertThat(original.issuedAt()).isEqualTo(sourceTime);
        assertThat(externalSales.recordSale(externalSale, actor)).isEqualTo(original);
        assertThat(inventory.getStockForCheckout(workspace.productId(), workspace.warehouseId()))
                .isEqualByComparingTo("2");

        var booked = transactions.get(transactionId, actor);
        if (pilot.change() != null) {
            assertThat(booked.tenders()).filteredOn(tender -> tender.method() == Method.CASH)
                    .singleElement().satisfies(tender -> {
                        assertThat(tender.exchangeRate().rate()).isEqualByComparingTo("50");
                        assertThat(tender.exchangeRate().source()).isEqualTo("Synthetic Caracas rate");
                        assertThat(tender.amount()).isEqualByComparingTo("387.50");
                        assertThat(tender.saleAmount()).isEqualByComparingTo("7.75");
                    });
            assertThat(booked.change().exchangeRate().rate()).isEqualByComparingTo("50");
            assertThat(booked.change().exchangeRate().source()).isEqualTo("Synthetic Caracas rate");
            assertThat(booked.change().amount()).isEqualByComparingTo("50.00");
        }
        var zone = ZoneId.of(pilot.timeZone());
        LocalDate saleDay = booked.timestamp().atZone(zone).toLocalDate();
        // Settlement reports use PostgreSQL CTE and lateral-join syntax.
        if (workspace.postgres()) {
            var beforeReversal = settlement.daily(saleDay, workspace.warehouseId(), actor);
            assertThat(beforeReversal.timeZone()).isEqualTo(pilot.timeZone());
            assertThat(beforeReversal.startsAt()).isEqualTo(saleDay.atStartOfDay(zone).toInstant());
            assertTenderTotals(pilot, beforeReversal, true, false);
            assertSalesTotals(pilot, beforeReversal, true, false);
            var sourceDay = settlement.daily(sourceTime.atZone(zone).toLocalDate(), workspace.warehouseId(), actor);
            assertThat(sourceDay.rows()).isEmpty();
            assertThat(sourceDay.sales()).isEmpty();
        }

        byte[] originalBytes = originalDocument(pilot);
        var pending = fiscal.issue(transactionId, Kind.SALE, null, pilot.documentLanguage(), originalBytes,
                actor, provider);
        assertThat(pending.status()).isEqualTo(Status.PENDING_RECONCILIATION);
        String documents = "/api/v1/transactions/" + transactionId + "/fiscal-documents";
        String originalDownload = documents + "/" + pending.operationId() + "/reprint";
        mvc.perform(pilotGet(documents, pilot, actor)).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].status").value("PENDING_RECONCILIATION"));
        mvc.perform(pilotGet(originalDownload, pilot, actor)).andExpect(status().isNotFound());

        assertThat(fiscal.issue(transactionId, Kind.SALE, null, pilot.documentLanguage(), originalBytes,
                actor, provider)).isEqualTo(pending);
        assertThat(fiscal.reconcile(pending.operationId(), actor, provider)).isEqualTo(pending);
        assertThat(provider.submitted).containsOnlyKeys(pending.operationId());
        assertThat(provider.submissions).isEqualTo(1);

        provider.allowLookup = true;
        var issued = fiscal.reconcile(pending.operationId(), actor, provider);
        assertThat(issued.operationId()).isEqualTo(pending.operationId());
        assertThat(issued.status()).isEqualTo(Status.ISSUED);
        assertThat(fiscal.issue(transactionId, Kind.SALE, null, pilot.documentLanguage(), originalBytes,
                actor, provider)).isEqualTo(issued);
        assertThat(provider.submissions).isEqualTo(1);

        var externalCorrection = new ExternalSaleImport.Correction(pilot.till(), pilot.correctionNumber(),
                pilot.originalNumber(), sourceTime.plusSeconds(60), pilot.correctionType());
        var reversal = externalSales.recordCorrection(externalCorrection, actor);
        assertThat(reversal.originalExternalReference()).isEqualTo(pilot.originalNumber());
        assertThat(reversal.transactionId()).isEqualTo(transactionId);
        assertThat(externalSales.recordCorrection(externalCorrection, actor)).isEqualTo(reversal);
        assertThat(externalSales.recordSale(externalSale, actor)).isEqualTo(original);
        assertThat(inventory.getStockForCheckout(workspace.productId(), workspace.warehouseId()))
                .isEqualByComparingTo("3");
        assertLedgerAndSettlement(pilot, workspace, transactionId, saleDay, zone);

        byte[] correctionBytes = correctionDocument(pilot);
        var corrected = fiscal.issue(transactionId, Kind.CORRECTION, issued.operationId(), pilot.documentLanguage(),
                correctionBytes, actor, provider);
        assertThat(corrected.status()).isEqualTo(Status.ISSUED);
        assertThat(fiscal.issue(transactionId, Kind.CORRECTION, issued.operationId(), pilot.documentLanguage(),
                correctionBytes, actor, provider)).isEqualTo(corrected);
        assertThat(provider.submitted).containsOnlyKeys(issued.operationId(), corrected.operationId());
        assertThat(provider.submissions).isEqualTo(2);

        Profile profile = profiles.findById(actor.getUserId()).orElseThrow();
        profile.setLanguage("en");
        profiles.saveAndFlush(profile);
        var fiscalSettings = settings.findByEcosystem_Id(actor.getEcosystemId()).orElseThrow();
        fiscalSettings.setTaxRate(money("0.02"));
        if (fiscalSettings.getTenderExchangePolicy() != null) {
            var revisedRate = new ExchangeRate("USD", "VES", money("49"), "Revised synthetic rate", Instant.now());
            fiscalSettings.setTenderExchangePolicy(new TenderExchangePolicy(3600, List.of(revisedRate)));
        }
        settings.saveAndFlush(fiscalSettings);
        var unchanged = transactions.get(transactionId, actor);
        assertThat(unchanged.tax()).isEqualByComparingTo(booked.tax());
        assertThat(unchanged.total()).isEqualByComparingTo(booked.total());
        assertThat(unchanged.tenders()).isEqualTo(booked.tenders());
        assertThat(unchanged.change()).isEqualTo(booked.change());

        mvc.perform(pilotGet(documents, pilot, actor)).andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(2))
                .andExpect(jsonPath("$[0].language").value(pilot.documentLanguage()))
                .andExpect(jsonPath("$[0].providerReference").value(pilot.originalNumber()))
                .andExpect(jsonPath("$[1].providerReference").value(pilot.correctionNumber()))
                .andExpect(jsonPath("$[1].originalOperationId").value(issued.operationId().toString()));
        mvc.perform(pilotGet(originalDownload, pilot, actor)).andExpect(status().isOk())
                .andExpect(content().bytes(originalBytes));
        mvc.perform(pilotGet(documents + "/" + corrected.operationId() + "/reprint", pilot, actor))
                .andExpect(status().isOk()).andExpect(content().bytes(correctionBytes));
        assertThat(provider.submissions).isEqualTo(2);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM fiscal_documents WHERE transaction_id = ?",
                Integer.class, transactionId)).isEqualTo(2);
        assertLedgerAndSettlement(pilot, workspace, transactionId, saleDay, zone);
    }

    private void assertLedgerAndSettlement(Pilot pilot, Workspace workspace, UUID transactionId, LocalDate saleDay,
            ZoneId zone) {
        assertThat(jdbc.queryForObject("SELECT count(*) FROM stock_movements WHERE product_id = ? AND type = 'OUT'",
                Integer.class, workspace.productId())).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM stock_movements WHERE product_id = ? AND type = 'IN'",
                Integer.class, workspace.productId())).isEqualTo(2);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM external_sale_references WHERE transaction_id = ?",
                Integer.class, transactionId)).isEqualTo(2);

        var reversalAudits = audits.findByEntityIdOrderByCreatedAtDesc(transactionId).stream()
                .filter(entry -> List.of("TRANSACTION_REFUNDED", "TRANSACTION_VOIDED").contains(entry.getAction()))
                .toList();
        assertThat(reversalAudits).hasSize(1);
        if (workspace.postgres()) {
            LocalDate reversalDay = reversalAudits.get(0).getCreatedAt().atZone(zone).toLocalDate();
            boolean sameDay = reversalDay.equals(saleDay);
            var reversalTotals = settlement.daily(reversalDay, workspace.warehouseId(), workspace.actor());
            assertTenderTotals(pilot, reversalTotals, sameDay, true);
            assertSalesTotals(pilot, reversalTotals, sameDay, true);
            if (!sameDay) {
                var originalTotals = settlement.daily(saleDay, workspace.warehouseId(), workspace.actor());
                assertTenderTotals(pilot, originalTotals, true, false);
                assertSalesTotals(pilot, originalTotals, true, false);
            }
        }
    }

    private static void assertTenderTotals(Pilot pilot, SettlementReport report, boolean sold, boolean reversed) {
        assertThat(report.rows()).hasSize(pilot.expectedTenders().size());
        for (var tender : pilot.expectedTenders()) {
            assertThat(report.rows()).filteredOn(row -> tender.currency().equals(row.currency())
                    && tender.method().equals(row.method())).singleElement().satisfies(row -> {
                        var net = money(tender.net());
                        var received = sold ? money(tender.received()) : BigDecimal.ZERO;
                        var change = sold ? money(tender.change()) : BigDecimal.ZERO;
                        var correction = reversed ? net.negate() : BigDecimal.ZERO;
                        assertThat(money(row.received())).isEqualByComparingTo(received);
                        assertThat(money(row.change())).isEqualByComparingTo(change);
                        assertThat(money(row.corrections())).isEqualByComparingTo(correction);
                        assertThat(money(row.net())).isEqualByComparingTo(received.subtract(change).add(correction));
                    });
        }
    }

    private static void assertSalesTotals(Pilot pilot, SettlementReport report, boolean sold, boolean reversed) {
        assertThat(report.undatedCorrections()).isZero();
        assertThat(report.sales()).singleElement().satisfies(row -> {
            var sale = sold ? money(pilot.total()) : BigDecimal.ZERO;
            var tax = sold ? money(pilot.tax()) : BigDecimal.ZERO;
            var correction = reversed ? money(pilot.total()) : BigDecimal.ZERO;
            assertThat(row.currency()).isEqualTo(pilot.currency());
            assertThat(money(row.sales())).isEqualByComparingTo(sale);
            boolean refunded = pilot.correctionType() == CorrectionType.REFUND;
            assertThat(money(row.refunds())).isEqualByComparingTo(refunded ? correction : BigDecimal.ZERO);
            assertThat(money(row.voids())).isEqualByComparingTo(refunded ? BigDecimal.ZERO : correction);
            assertThat(money(row.net())).isEqualByComparingTo(sale.subtract(correction));
            assertThat(money(row.taxCollected())).isEqualByComparingTo(reversed ? tax.subtract(money(pilot.tax())) : tax);
        });
    }

    private Workspace seedWorkspace(Pilot pilot) {
        String name = "Synthetic " + pilot.city();
        var tenant = ecosystems.saveAndFlush(Ecosystem.create(name));
        UUID actorId = UUID.randomUUID();
        String email = actorId + "@fixture.invalid";
        Boolean postgres = jdbc.execute((ConnectionCallback<Boolean>) connection ->
                connection.getMetaData().getDatabaseProductName().equals("PostgreSQL"));
        if (Boolean.TRUE.equals(postgres)) {
            jdbc.update("INSERT INTO auth.users (id, email) VALUES (?, ?)", actorId, email);
        }
        var actorProfile = profiles.findById(actorId).orElseGet(() -> Profile.create(actorId, email, name, true));
        actorProfile.setEcosystem(tenant);
        actorProfile.setLanguage("es");
        profiles.saveAndFlush(actorProfile);
        var actor = TestFixtures.currentUser(actorId, tenant.getId(), AppRole.admin);

        var merchant = WorkspaceSettings.createDefault(tenant, money(pilot.taxRate()));
        merchant.setBusinessName(name);
        merchant.setBusinessCountry(pilot.country());
        merchant.setBusinessTimeZone(pilot.timeZone());
        merchant.setBaseCurrency(pilot.currency());
        if (pilot.change() != null) {
            var rates = pilot.tenders().stream().map(Input::exchangeRate).filter(rate -> rate != null).toList();
            merchant.setAcceptedTenderCurrencies(List.of(pilot.change().currency()));
            merchant.setTenderExchangePolicy(new TenderExchangePolicy(3600, rates));
        }
        settings.saveAndFlush(merchant);

        var warehouse = TestFixtures.saveWarehouse(warehouses, tenant, "Synthetic shop", pilot.city());
        var product = Product.create("Synthetic item", "SYNTH-ITEM", "Fixture", money("10.00"), warehouse, 0, null);
        product.setPriceCurrency(pilot.currency());
        products.saveAndFlush(product);
        movements.create(new StockMovementCreate(StockMovementType.IN, product.getId(), 3, null,
                warehouse.getId(), "Synthetic opening stock", null, null), actor);
        return new Workspace(actor, warehouse.getId(), product.getId(), Boolean.TRUE.equals(postgres));
    }

    private static MockHttpServletRequestBuilder pilotGet(String path, Pilot pilot, CurrentUser actor) {
        // Use a dedicated client per scenario so other tests do not consume its quota.
        return get(path).with(request -> {
            request.setRemoteAddr(pilot.testClient());
            return request;
        }).with(authentication(new UsernamePasswordAuthenticationToken(actor, null, actor.getAuthorities())));
    }

    private static byte[] originalDocument(Pilot pilot) {
        return """
                {"synthetic":true,"number":"%s","language":"%s","currency":"%s","total":"%s"}
                """.formatted(pilot.originalNumber(), pilot.documentLanguage(), pilot.currency(), pilot.total())
                .getBytes(StandardCharsets.UTF_8);
    }

    private static byte[] correctionDocument(Pilot pilot) {
        return """
                {"synthetic":true,"number":"%s","original":"%s","language":"%s","total":"-%s"}
                """.formatted(pilot.correctionNumber(), pilot.originalNumber(), pilot.documentLanguage(), pilot.total())
                .getBytes(StandardCharsets.UTF_8);
    }

    private static BigDecimal money(String value) {
        return new BigDecimal(value);
    }

    private record Pilot(String city, String country, String timeZone, String documentLanguage, String currency,
            String taxRate, String tax, String total, String till, String originalNumber, String correctionNumber,
            String testClient, CorrectionType correctionType, List<Input> tenders, ExternalSaleImport.ExpectedChange change,
            List<TenderTotal> expectedTenders) {}

    private record TenderTotal(String currency, String method, String received, String change, String net) {}

    private record Workspace(CurrentUser actor, UUID warehouseId, UUID productId, boolean postgres) {}

    private static final class SyntheticTill implements Provider {
        private final Pilot pilot;
        private final Map<UUID, Artifact> submitted = new HashMap<>();
        private boolean allowLookup;
        private int submissions;

        private SyntheticTill(Pilot pilot) {
            this.pilot = pilot;
        }

        @Override
        public String id() {
            return pilot.till();
        }

        @Override
        public Lookup lookup(UUID operationId) {
            Artifact artifact = submitted.get(operationId);
            if (artifact == null) return Missing.SAFE_TO_SUBMIT;
            return allowLookup ? new Found(artifact) : Missing.UNKNOWN;
        }

        @Override
        public Artifact submit(Operation operation) throws UncertainOutcome {
            submissions++;
            String number = operation.kind() == Kind.SALE ? pilot.originalNumber() : pilot.correctionNumber();
            var artifact = new Artifact(number, "application/json", operation.payload());
            submitted.put(operation.operationId(), artifact);
            if (operation.kind() == Kind.SALE) throw new UncertainOutcome();
            return artifact;
        }
    }
}
