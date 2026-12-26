package com.prodwatch.api.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.prodwatch.api.dto.transaction.QuoteRequest;
import com.prodwatch.api.dto.transaction.SaleQuote;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import java.util.List;

import com.prodwatch.api.dto.movement.StockMovementCreate;
import com.prodwatch.api.dto.product.ProductTax;
import com.prodwatch.api.dto.product.TaxRate;
import com.prodwatch.api.dto.settings.ExchangeRate;
import com.prodwatch.api.dto.settings.SettingsUpdateRequest;
import com.prodwatch.api.dto.settings.TenderExchangePolicy;
import com.prodwatch.api.dto.transaction.CartItemDto;
import com.prodwatch.api.dto.transaction.SalePayment;
import com.prodwatch.api.dto.transaction.SalePayment.Method;
import com.prodwatch.api.dto.transaction.TransactionCreate;
import com.prodwatch.api.entity.AppRole;
import com.prodwatch.api.entity.Product;
import com.prodwatch.api.entity.ProductUnit;
import com.prodwatch.api.entity.StockMovementType;
import com.prodwatch.api.entity.Warehouse;
import com.prodwatch.api.error.BusinessRuleException;
import com.prodwatch.api.error.InsufficientStockException;
import com.prodwatch.api.repository.EcosystemRepository;
import com.prodwatch.api.repository.ProductRepository;
import com.prodwatch.api.repository.ProfileRepository;
import com.prodwatch.api.repository.UserRoleRepository;
import com.prodwatch.api.repository.WarehouseRepository;
import com.prodwatch.api.support.AbstractIntegrationTest;
import com.prodwatch.api.support.TestFixtures;

import jakarta.persistence.EntityManager;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest
@ActiveProfiles("test")
@Transactional
class TransactionServiceTest extends AbstractIntegrationTest {

    @Autowired
    private TransactionService transactionService;

    @Autowired
    private PostingOperations posting;

    @Autowired
    private StockMovementService stockMovementService;

    @Autowired
    private InventoryBalanceService inventoryBalanceService;

    @Autowired
    private ProductRepository productRepository;

    @Autowired
    private WarehouseRepository warehouseRepository;

    @Autowired
    private ProfileRepository profileRepository;

    @Autowired
    private UserRoleRepository userRoleRepository;

    @Autowired
    private EcosystemRepository ecosystemRepository;

    @Autowired
    private ProductTaxService taxes;

    @Autowired
    private SettingsService settingsService;

    @Autowired
    private EntityManager entities;

    @Autowired
    private ObjectMapper json;

    @Autowired
    private org.springframework.jdbc.core.JdbcTemplate jdbc;

    private Product product;
    private Warehouse warehouse;

    @BeforeEach
    void setUp() {
        TestFixtures.seedUser(profileRepository, userRoleRepository, ecosystemRepository, TestFixtures.CASHIER_ID, AppRole.cashier);
        TestFixtures.seedUser(profileRepository, userRoleRepository, ecosystemRepository, TestFixtures.WORKER_ID, AppRole.warehouse_worker);
        warehouse = TestFixtures.saveWarehouse(warehouseRepository, ecosystemRepository, "POS WH", "Front");
        assignWarehouse(warehouse.getId(), TestFixtures.WORKER_ID, TestFixtures.CASHIER_ID);
        product = productRepository.save(Product.create(
                "POS item",
                "POS-001",
                "general",
                new BigDecimal("10.00"),
                warehouse,
                2,
                new String[0]));

        stockMovementService.create(
                new StockMovementCreate(StockMovementType.IN, product.getId(), 10, null, warehouse.getId(), "Test Supplier", null, "seed"),
                TestFixtures.currentUser(TestFixtures.WORKER_ID, AppRole.warehouse_worker));
    }

    @Test
    void duplicateCheckoutReturnsSavedResultEvenAfterStockChanges() {
        var key = java.util.UUID.randomUUID();
        var user = TestFixtures.currentUser(TestFixtures.CASHIER_ID, AppRole.cashier);
        var request = checkoutRequest(10, new BigDecimal("100.00"), new BigDecimal("16.00"), new BigDecimal("116.00"));
        var saved = posting.checkout(key, request, user);
        var replay = posting.checkout(key, request, user);
        assertThat(replay.id()).isEqualTo(saved.id());
        assertThat(replay.timestamp()).isEqualTo(saved.timestamp());
        assertThat(replay.status()).isEqualTo(saved.status());
        assertThat(inventoryBalanceService.getStockForCheckout(product.getId(), warehouse.getId())).isZero();
    }

    @Test
    void preQuotePostingKeyReplaysItsOriginalReceipt() throws Exception {
        record OriginalRequest(List<CartItemDto> items, BigDecimal subtotal, BigDecimal tax, BigDecimal total, String currency) {}
        var user = TestFixtures.currentUser(TestFixtures.CASHIER_ID, AppRole.cashier);
        var request = checkoutRequest(10, new BigDecimal("100.00"), new BigDecimal("16.00"), new BigDecimal("116.00"));
        var original = new OriginalRequest(request.items(), request.subtotal(), request.tax(), request.total(), null);
        byte[] bytes = json.writeValueAsBytes(json.valueToTree(original));
        String hash = java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(bytes));
        var receipt = transactionService.checkout(request, user);
        com.fasterxml.jackson.databind.node.ObjectNode saved = json.valueToTree(receipt);
        ((com.fasterxml.jackson.databind.node.ObjectNode) saved.get("items").get(0)).remove("amounts");
        saved.remove(List.of("tenders", "change"));
        UUID key = UUID.randomUUID();
        jdbc.update("insert into operation_results (ecosystem_id, operation_key, actor_id, kind, request_hash, response_json) "
                + "values (?, ?, ?, 'checkout', ?, ?)", TestFixtures.DEMO_ECOSYSTEM_ID, key, user.getUserId(), hash,
                json.writeValueAsString(saved));
        var replay = posting.checkout(key, request, user);
        assertThat(replay.id()).isEqualTo(receipt.id());
        assertThat(replay.items().get(0).amounts()).isNull();
        assertThat(replay.tenders()).isEmpty();
        assertThat(replay.change()).isNull();
        assertThat(replay.total()).isEqualByComparingTo("116.00");
    }

    @Test
    void checkoutDeductsStockAtomically() {
        TransactionCreate request = checkoutRequest(2, new BigDecimal("20.00"), new BigDecimal("3.20"), new BigDecimal("23.20"));

        transactionService.checkout(request, TestFixtures.currentUser(TestFixtures.CASHIER_ID, AppRole.cashier));

        assertThat(inventoryBalanceService.getStockForCheckout(product.getId(), warehouse.getId())).isEqualByComparingTo("8");
    }

    @Test
    void historicalReceiptKeepsItsAmountsAfterTheProductIsClassified() {
        var cashier = TestFixtures.currentUser(TestFixtures.CASHIER_ID, AppRole.cashier);
        var sale = transactionService.checkout(checkoutRequest(1, new BigDecimal("10.00"),
                new BigDecimal("1.60"), new BigDecimal("11.60")), cashier);

        TestFixtures.seedUser(profileRepository, userRoleRepository, ecosystemRepository, TestFixtures.ADMIN_ID, AppRole.admin);
        var admin = TestFixtures.currentUser(TestFixtures.ADMIN_ID, AppRole.admin);
        taxes.addRate(new TaxRate("fixture", Instant.EPOCH, null, BigDecimal.ZERO, true), admin);
        taxes.assign(product, new ProductTax("fixture", ProductTax.PriceConvention.GROSS), admin);
        entities.flush();
        entities.clear();

        var receipt = transactionService.get(sale.id(), cashier);
        assertThat(receipt.items()).hasSize(1);
        var item = receipt.items().get(0);
        assertThat(item.sku()).isEqualTo(sale.items().get(0).sku());
        assertThat(item.qty()).isEqualByComparingTo("1");
        assertThat(item.unitPrice()).isEqualByComparingTo("10");
        assertThat(receipt.subtotal()).isEqualByComparingTo("10");
        assertThat(receipt.tax()).isEqualByComparingTo("1.60");
        assertThat(receipt.total()).isEqualByComparingTo("11.60");
    }

    @Test
    void checkoutFailsOnOversell() {
        TransactionCreate request = checkoutRequest(20, new BigDecimal("200.00"), new BigDecimal("32.00"), new BigDecimal("232.00"));

        assertThatThrownBy(() -> transactionService.checkout(
                        request, TestFixtures.currentUser(TestFixtures.CASHIER_ID, AppRole.cashier)))
                .isInstanceOf(InsufficientStockException.class);

        assertThat(inventoryBalanceService.getStockForCheckout(product.getId(), warehouse.getId())).isEqualByComparingTo("10");
    }

    @Test
    void checkoutRoundsTheSumOfExactMeasuredLinesThenAppliesTax() {
        Product coffee = Product.create(
                "Coffee", "COFFEE", "general", new BigDecimal("13.99"), warehouse, 0, new String[0]);
        Product sample = Product.create(
                "Sample", "SAMPLE", "general", BigDecimal.ONE, warehouse, 0, new String[0]);
        for (Product measured : List.of(coffee, sample)) {
            measured.setUnits(ProductUnit.KG, 3, null, null, null);
            productRepository.save(measured);
            stockMovementService.create(
                    new StockMovementCreate(StockMovementType.IN, measured.getId(), new BigDecimal("1.000"),
                            null, warehouse.getId(), "Supplier", null, null),
                    TestFixtures.currentUser(TestFixtures.WORKER_ID, AppRole.warehouse_worker));
        }

        CartItemDto coffeeLine = measuredLine(coffee, "0.750");
        CartItemDto sampleLine = measuredLine(sample, "0.002");
        var response = transactionService.checkout(new TransactionCreate(List.of(coffeeLine, sampleLine, sampleLine),
                        new BigDecimal("10.50"), new BigDecimal("1.68"), new BigDecimal("12.18")),
                TestFixtures.currentUser(TestFixtures.CASHIER_ID, AppRole.cashier));

        assertThat(response.items().get(0).qty()).isEqualByComparingTo("0.750");
        assertThat(response.subtotal()).isEqualByComparingTo("10.50");
        assertThat(inventoryBalanceService.getStockForCheckout(coffee.getId(), warehouse.getId()))
                .isEqualByComparingTo("0.250");
        assertThat(inventoryBalanceService.getStockForCheckout(sample.getId(), warehouse.getId()))
                .isEqualByComparingTo("0.996");
    }

    @Test
    void checkoutRejectsMultipleLinesExceedingOneWarehouseBalance() {
        CartItemDto line = measuredLine(product, "6");
        var request = new TransactionCreate(List.of(line, line),
                new BigDecimal("120.00"), new BigDecimal("19.20"), new BigDecimal("139.20"));

        assertThatThrownBy(() -> transactionService.checkout(
                        request, TestFixtures.currentUser(TestFixtures.CASHIER_ID, AppRole.cashier)))
                .isInstanceOfSatisfying(InsufficientStockException.class, error -> {
                    assertThat(error.quantities().requested()).isEqualByComparingTo("12");
                    assertThat(error.quantities().available()).isEqualByComparingTo("10");
                });
    }

    @Test
    void checkoutRejectsFractionalPieceQuantity() {
        var request = new TransactionCreate(List.of(measuredLine(product, "0.75")),
                new BigDecimal("7.50"), new BigDecimal("1.20"), new BigDecimal("8.70"));

        assertThatThrownBy(() -> transactionService.checkout(
                        request, TestFixtures.currentUser(TestFixtures.CASHIER_ID, AppRole.cashier)))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        error -> assertThat(error.getCode()).isEqualTo("INVALID_QUANTITY"));
    }

    private void classify(Product item, String code, String rate, boolean exempt, ProductTax.PriceConvention convention) {
        var admin = TestFixtures.currentUser(TestFixtures.ADMIN_ID, AppRole.admin);
        taxes.addRate(new TaxRate(code, Instant.EPOCH, null, new BigDecimal(rate), exempt), admin);
        taxes.assign(item, new ProductTax(code, convention), admin);
    }

    private void seedAdmin() {
        TestFixtures.seedUser(profileRepository, userRoleRepository, ecosystemRepository, TestFixtures.ADMIN_ID, AppRole.admin);
    }

    private SaleQuote quote(Product... products) {
        var request = new QuoteRequest(java.util.Arrays.stream(products).map(item ->
                new QuoteRequest.Line(item.getId(), BigDecimal.ONE, warehouse.getId())).toList());
        return transactionService.quote(request, TestFixtures.currentUser(TestFixtures.CASHIER_ID, AppRole.cashier));
    }

    @Test
    void mixedGrossQuotePersistsTheEffectiveRatesAndAmounts() {
        seedAdmin();
        product.setPrice(new BigDecimal("11.90"));
        product.setPriceCurrency("EUR");
        classify(product, "standard", "0.19", false, ProductTax.PriceConvention.GROSS);
        Product reduced = Product.create("Book", "BOOK", "general", new BigDecimal("10.70"), warehouse, 0, new String[0]);
        reduced.setPriceCurrency("EUR");
        productRepository.save(reduced);
        classify(reduced, "reduced", "0.07", false, ProductTax.PriceConvention.GROSS);
        stockMovementService.create(new StockMovementCreate(StockMovementType.IN, reduced.getId(), 5, null,
                warehouse.getId(), "Test Supplier", null, null),
                TestFixtures.currentUser(TestFixtures.WORKER_ID, AppRole.warehouse_worker));
        var cashier = TestFixtures.currentUser(TestFixtures.CASHIER_ID, AppRole.cashier);
        var quote = quote(product, reduced);
        assertThat(quote.subtotal()).isEqualByComparingTo("20.00");
        assertThat(quote.tax()).isEqualByComparingTo("2.60");
        assertThat(quote.total()).isEqualByComparingTo("22.60");
        assertThat(quote.items().get(0).amounts().tax()).isEqualByComparingTo("1.90");
        assertThat(quote.items().get(1).amounts().net()).isEqualByComparingTo("10.00");
        var request = json.convertValue(quote, TransactionCreate.class);
        UUID key = UUID.randomUUID();
        var sale = posting.checkout(key, request, cashier);

        // An equal-valued successor changes the identity of the accepted tax schedule.
        var admin = TestFixtures.currentUser(TestFixtures.ADMIN_ID, AppRole.admin);
        taxes.addRate(new TaxRate("standard", Instant.EPOCH.plusSeconds(1), null, new BigDecimal("0.19"), false), admin);
        assertThatThrownBy(() -> transactionService.checkout(request, cashier))
                .isInstanceOfSatisfying(BusinessRuleException.class, e -> assertThat(e.getCode()).isEqualTo("CART_PRICE_CHANGED"));
        var previousRateQuote = json.convertValue(quote(product, reduced), TransactionCreate.class);
        taxes.addRate(new TaxRate("standard", Instant.EPOCH.plusSeconds(2), null, new BigDecimal("0.20"), false), admin);
        assertThatThrownBy(() -> transactionService.checkout(previousRateQuote, cashier))
                .isInstanceOfSatisfying(BusinessRuleException.class, e -> assertThat(e.getCode()).isEqualTo("CART_PRICE_CHANGED"));
        var updatedQuote = quote(product, reduced);
        assertThat(updatedQuote.tax()).isEqualByComparingTo("2.68");
        var refreshed = json.convertValue(updatedQuote, TransactionCreate.class);
        product.setPrice(new BigDecimal("99.00"));
        assertThatThrownBy(() -> transactionService.checkout(refreshed, cashier))
                .isInstanceOfSatisfying(BusinessRuleException.class, e -> assertThat(e.getCode()).isEqualTo("CART_PRICE_CHANGED"));

        entities.flush();
        entities.clear();
        var receipt = transactionService.get(sale.id(), cashier);
        assertThat(receipt.total()).isEqualByComparingTo("22.60");
        assertThat(receipt.tax()).isEqualByComparingTo("2.60");
        assertThat(receipt.items().get(0).amounts().effectiveFrom()).isEqualTo(Instant.EPOCH);
        assertThat(receipt.items().get(0).amounts().rate()).isEqualByComparingTo("0.19");
        assertThat(receipt.items().get(1).amounts().gross()).isEqualByComparingTo("10.70");
        assertThat(posting.checkout(key, request, cashier).id()).isEqualTo(sale.id());
    }

    @ParameterizedTest
    @CsvSource({"JPY,13,1,14", "EUR,1.25,0.13,1.38", "KWD,1.235,0.124,1.359", "CLF,1.2345,0.1235,1.3580"})
    void netAmountsUseBookingPrecision(String currency, String price, String tax, String gross) {
        seedAdmin();
        product.setPriceCurrency(currency);
        product.setPrice(new BigDecimal(price));
        classify(product, "ten", "0.10", false, ProductTax.PriceConvention.NET);
        var quote = quote(product);
        assertThat(quote.items().get(0).amounts().tax()).isEqualByComparingTo(tax);
        var cashier = TestFixtures.currentUser(TestFixtures.CASHIER_ID, AppRole.cashier);
        var sale = transactionService.checkout(json.convertValue(quote, TransactionCreate.class), cashier);
        entities.flush();
        entities.clear();
        var receipt = transactionService.get(sale.id(), cashier);
        assertThat(receipt.currency()).isEqualTo(currency);
        assertThat(receipt.items().get(0).unitPrice()).isEqualByComparingTo(price);
        assertThat(receipt.items().get(0).amounts().gross()).isEqualByComparingTo(gross);
        assertThat(receipt.total()).isEqualTo(new BigDecimal(gross));
        assertThat(receipt.items().get(0).amounts().bookingPrecision()).isEqualTo(new BigDecimal(gross).scale());
    }

    @Test
    void missingTokenCannotAcceptClassifiedCartEvenIfTotalsMatch() {
        seedAdmin();
        classify(product, "standard", "0.16", false, ProductTax.PriceConvention.NET);
        var cashier = TestFixtures.currentUser(TestFixtures.CASHIER_ID, AppRole.cashier);
        var legacy = checkoutRequest(1, new BigDecimal("10.00"), new BigDecimal("1.60"), new BigDecimal("11.60"));
        assertThatThrownBy(() -> transactionService.checkout(legacy, cashier)).isInstanceOfSatisfying(
                BusinessRuleException.class, e -> assertThat(e.getCode()).isEqualTo("CART_PRICE_CHANGED"));
        assertThat(inventoryBalanceService.getStockForCheckout(product.getId(), warehouse.getId())).isEqualByComparingTo("10");
    }

    @Test
    void exemptMeasuredLineRecordsItsFractionalRounding() {
        seedAdmin();
        Product measured = Product.create("Flour", "FLOUR", "general", new BigDecimal("1.25"), warehouse, 0, new String[0]);
        measured.setUnits(ProductUnit.KG, 3, null, null, null);
        productRepository.save(measured);
        classify(measured, "exempt", "0", true, ProductTax.PriceConvention.NET);
        stockMovementService.create(new StockMovementCreate(StockMovementType.IN, measured.getId(), 1, null,
                warehouse.getId(), "Test Supplier", null, null),
                TestFixtures.currentUser(TestFixtures.WORKER_ID, AppRole.warehouse_worker));
        var cashier = TestFixtures.currentUser(TestFixtures.CASHIER_ID, AppRole.cashier);
        var quote = transactionService.quote(new QuoteRequest(List.of(new QuoteRequest.Line(
                measured.getId(), new BigDecimal("0.125"), warehouse.getId()))), cashier);
        var amounts = quote.items().get(0).amounts();
        assertThat(amounts.exempt()).isTrue();
        assertThat(amounts.tax()).isZero();
        assertThat(amounts.gross()).isEqualByComparingTo("0.16");
        assertThat(amounts.rounding()).isEqualByComparingTo("0.00375");
    }

    @Test
    void splitTenderAndChangeSurviveRateCorrectionsAndReplay() {
        seedAdmin();
        classify(product, "tender-exempt", "0", true, ProductTax.PriceConvention.NET);
        Instant observed = Instant.now().minusSeconds(60);
        var rate = new ExchangeRate("USD", "VES", new BigDecimal("50"), "Synthetic reference", observed);
        setTenderPolicy("USD", List.of("VES"), rate);

        var quote = quote(product);
        var tender = List.of(tender(Method.CARD, "USD", "4", null), tender(Method.CASH, "VES", "350", rate));
        var request = checkoutWithTender(quote, tender, "VES");
        var cashier = TestFixtures.currentUser(TestFixtures.CASHIER_ID, AppRole.cashier);
        UUID key = UUID.randomUUID();
        var sale = posting.checkout(key, request, cashier);
        assertThat(sale.tenders()).hasSize(2);
        assertThat(sale.tenders().get(0).saleAmount()).isEqualTo(new BigDecimal("4.00"));
        assertThat(sale.tenders().get(1).saleAmount()).isEqualTo(new BigDecimal("7.00"));
        assertThat(sale.change().amount()).isEqualTo(new BigDecimal("50.00"));
        assertThat(sale.change().saleAmount()).isEqualTo(new BigDecimal("1.00"));
        assertThat(sale.change().exchangeRate()).isEqualTo(rate);

        var corrected = new ExchangeRate("USD", "VES", new BigDecimal("49"), rate.source(), observed);
        setTenderPolicy(null, null, corrected);
        entities.flush();
        entities.clear();

        var saved = transactionService.get(sale.id(), cashier);
        assertThat(saved.tenders()).isEqualTo(sale.tenders());
        assertThat(saved.change()).isEqualTo(sale.change());
        var replay = posting.checkout(key, request, cashier);
        assertThat(replay.id()).isEqualTo(sale.id());
        assertThat(replay.tenders()).isEqualTo(sale.tenders());
        assertThat(replay.change()).isEqualTo(sale.change());
        assertThatThrownBy(() -> transactionService.checkout(request, cashier))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        error -> assertThat(error.getCode()).isEqualTo("TENDER_RATE_CHANGED"));
        assertThatThrownBy(() -> posting.checkout(key, checkoutWithTender(quote, List.of(
                tender(Method.CARD, "USD", "5", null), tender(Method.CASH, "VES", "350", rate)), "VES"), cashier))
                .isInstanceOf(com.prodwatch.api.error.OperationKeyConflictException.class);
        assertThat(inventoryBalanceService.getStockForCheckout(product.getId(), warehouse.getId()))
                .isEqualByComparingTo("9");
    }

    @Test
    void foreignTenderRequiresConfirmationOfTheCurrentSourceAndObservationTime() {
        seedAdmin();
        classify(product, "tender-exempt", "0", true, ProductTax.PriceConvention.NET);
        var cashier = TestFixtures.currentUser(TestFixtures.CASHIER_ID, AppRole.cashier);
        var quote = quote(product);
        var observed = Instant.now().minusSeconds(60);
        var current = new ExchangeRate("USD", "VES", new BigDecimal("50"), "Corrected reference", observed);
        setTenderPolicy("USD", List.of("VES"), current);

        var missing = tender(Method.CASH, "VES", "500", null);
        var oldSource = tender(Method.CASH, "VES", "500",
                new ExchangeRate("USD", "VES", current.rate(), "Original reference", observed));
        var oldObservation = tender(Method.CASH, "VES", "500",
                new ExchangeRate("USD", "VES", current.rate(), current.source(), observed.minusSeconds(60)));
        for (var unconfirmed : List.of(missing, oldSource, oldObservation)) {
            var request = checkoutWithTender(quote, List.of(unconfirmed), null);
            assertThatThrownBy(() -> transactionService.checkout(request, cashier))
                    .isInstanceOfSatisfying(BusinessRuleException.class,
                            error -> assertThat(error.getCode()).isEqualTo("TENDER_RATE_CHANGED"));
        }

        var confirmed = tender(Method.CASH, "VES", "500", current);
        var sale = transactionService.checkout(checkoutWithTender(quote, List.of(confirmed), null), cashier);
        assertThat(sale.tenders().get(0).exchangeRate()).isEqualTo(current);
        assertThat(inventoryBalanceService.getStockForCheckout(product.getId(), warehouse.getId()))
                .isEqualByComparingTo("9");
    }

    @Test
    void foreignCashCanBeReturnedWhenTheCardAloneRoundsToTheQuotedTotal() {
        seedAdmin();
        classify(product, "tender-exempt", "0", true, ProductTax.PriceConvention.NET);
        var rate = new ExchangeRate("USD", "VES", new BigDecimal("50"), "Synthetic reference",
                Instant.now().minusSeconds(60));
        setTenderPolicy("USD", List.of("VES"), rate);
        var cashier = TestFixtures.currentUser(TestFixtures.CASHIER_ID, AppRole.cashier);
        var quote = quote(product);
        var overpaidByCard = List.of(tender(Method.CARD, "VES", "500.30", rate),
                tender(Method.CASH, "VES", "0.50", rate));
        assertThatThrownBy(() -> transactionService.checkout(checkoutWithTender(quote, overpaidByCard, "VES"), cashier))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        error -> assertThat(error.getCode()).isEqualTo("TENDER_CHANGE_UNAVAILABLE"));
        var tenders = List.of(tender(Method.CARD, "VES", "500.20", rate),
                tender(Method.CASH, "VES", "0.50", rate));
        var sale = transactionService.checkout(checkoutWithTender(quote, tenders, "VES"), cashier);

        assertThat(sale.total()).isEqualByComparingTo("10.00");
        assertThat(sale.change().amount()).isEqualByComparingTo("0.50");
        assertThat(sale.change().saleAmount()).isEqualByComparingTo("0.01");
    }

    @Test
    void differentMinorUnitsPreserveDirectionAndCannotGainCreditBySplitting() {
        seedAdmin();
        product.setPriceCurrency("KWD");
        product.setPrice(new BigDecimal("1.001"));
        classify(product, "tender-exempt", "0", true, ProductTax.PriceConvention.GROSS);
        var rate = new ExchangeRate("JPY", "KWD", new BigDecimal("0.0016"), "Synthetic reference",
                Instant.now().minusSeconds(60));
        setTenderPolicy("KWD", List.of("JPY"), rate);
        var quote = quote(product);
        var cashier = TestFixtures.currentUser(TestFixtures.CASHIER_ID, AppRole.cashier);

        var split = List.of(tender(Method.CASH, "JPY", "1", rate), tender(Method.CASH, "JPY", "1", rate),
                tender(Method.CASH, "JPY", "623", rate));
        assertThatThrownBy(() -> transactionService.checkout(checkoutWithTender(quote, split, null), cashier))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        error -> assertThat(error.getCode()).isEqualTo("INSUFFICIENT_TENDER"));
        assertThatThrownBy(() -> transactionService.checkout(checkoutWithTender(quote,
                List.of(tender(Method.CASH, "JPY", "626.1", rate)), "JPY"), cashier))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        error -> assertThat(error.getCode()).isEqualTo("INVALID_TENDER"));

        var paid = List.of(tender(Method.CASH, "JPY", "1", rate), tender(Method.CASH, "JPY", "626", rate));
        assertThatThrownBy(() -> transactionService.checkout(checkoutWithTender(quote, paid, "JPY"), cashier))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        error -> assertThat(error.getCode()).isEqualTo("TENDER_CHANGE_UNAVAILABLE"));

        product.setPrice(new BigDecimal("1.002"));
        var sale = transactionService.checkout(checkoutWithTender(quote(product), paid, "JPY"), cashier);
        assertThat(sale.total()).isEqualTo(new BigDecimal("1.002"));
        assertThat(sale.tenders().get(0).amount()).isEqualTo(new BigDecimal("1"));
        assertThat(sale.tenders().get(0).saleAmount()).isEqualTo(new BigDecimal("0.002"));
        assertThat(sale.tenders().get(1).saleAmount()).isEqualTo(new BigDecimal("1.001"));
        assertThat(sale.change().amount()).isEqualTo(new BigDecimal("1"));
        assertThat(sale.change().saleAmount()).isEqualTo(new BigDecimal("0.001"));
        assertThat(sale.tenders().get(1).exchangeRate().fromCurrency()).isEqualTo("JPY");
        assertThat(sale.tenders().get(1).exchangeRate().toCurrency()).isEqualTo("KWD");
        assertThat(inventoryBalanceService.getStockForCheckout(product.getId(), warehouse.getId()))
                .isEqualByComparingTo("9");
    }

    @Test
    void onlyAcceptedTenderWithCurrentConfiguredRateCanPost() {
        seedAdmin();
        classify(product, "tender-exempt", "0", true, ProductTax.PriceConvention.GROSS);
        var cashier = TestFixtures.currentUser(TestFixtures.CASHIER_ID, AppRole.cashier);
        var quote = quote(product);
        var stale = new ExchangeRate("USD", "VES", new BigDecimal("50"), "Synthetic reference", Instant.EPOCH);
        var request = checkoutWithTender(quote, List.of(tender(Method.CASH, "VES", "500", stale)), null);
        assertThatThrownBy(() -> transactionService.checkout(request, cashier))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        error -> assertThat(error.getCode()).isEqualTo("TENDER_CURRENCY_NOT_ACCEPTED"));
        setTenderPolicy("EUR", List.of("VES"));
        assertThatThrownBy(() -> transactionService.checkout(request, cashier))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        error -> assertThat(error.getCode()).isEqualTo("TENDER_RATE_UNAVAILABLE"));
        setTenderPolicy(null, null, stale);
        assertThatThrownBy(() -> transactionService.checkout(request, cashier))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        error -> assertThat(error.getCode()).isEqualTo("TENDER_RATE_STALE"));
        var future = new ExchangeRate("USD", "VES", new BigDecimal("50"), "Synthetic reference",
                Instant.now().plusSeconds(3600));
        setTenderPolicy(null, null, future);
        assertThatThrownBy(() -> transactionService.checkout(request, cashier))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        error -> assertThat(error.getCode()).isEqualTo("TENDER_RATE_UNAVAILABLE"));

        var reverse = new ExchangeRate("VES", "USD", new BigDecimal("0.02"), stale.source(), stale.asOf());
        assertThatThrownBy(() -> setTenderPolicy(null, null, stale, reverse))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        error -> assertThat(error.getCode()).isEqualTo("INVALID_TENDER_POLICY"));
        assertThat(inventoryBalanceService.getStockForCheckout(product.getId(), warehouse.getId()))
                .isEqualByComparingTo("10");

        // A catalog may still sell in a previously recorded currency after a new workspace base is set.
        var sameCurrency = checkoutWithTender(quote, List.of(tender(Method.CASH, "USD", "10", null)), null);
        var sale = transactionService.checkout(sameCurrency, cashier);
        assertThat(sale.tenders().get(0).saleAmount()).isEqualTo(new BigDecimal("10.00"));
        assertThat(sale.change()).isNull();
    }

    private void setTenderPolicy(String base, List<String> currencies, ExchangeRate... rates) {
        var update = new SettingsUpdateRequest(null, null, null, null, null, null, null, null, base, null,
                null, currencies, new TenderExchangePolicy(3600, List.of(rates)));
        settingsService.update(update, TestFixtures.currentUser(TestFixtures.ADMIN_ID, AppRole.admin));
    }

    private static SalePayment.Input tender(Method method, String currency, String amount, ExchangeRate rate) {
        return new SalePayment.Input(method, currency, new BigDecimal(amount), rate);
    }

    private TransactionCreate checkoutWithTender(SaleQuote quote, List<SalePayment.Input> tenders, String changeCurrency) {
        var cart = json.convertValue(quote, TransactionCreate.class);
        return new TransactionCreate(cart.items(), cart.subtotal(), cart.tax(), cart.total(), cart.currency(),
                cart.quoteToken(), tenders, changeCurrency);
    }

    private CartItemDto measuredLine(Product item, String quantity) {
        return new CartItemDto(
                item.getId(), item.getName(), item.getSku(), new BigDecimal(quantity), item.getPrice(), warehouse.getId());
    }

    private TransactionCreate checkoutRequest(int qty, BigDecimal subtotal, BigDecimal tax, BigDecimal total) {
        CartItemDto item = new CartItemDto(
                product.getId(), product.getName(), product.getSku(), qty, product.getPrice(), warehouse.getId());
        return new TransactionCreate(List.of(item), subtotal, tax, total);
    }
}
