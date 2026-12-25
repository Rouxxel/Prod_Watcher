package com.prodwatch.api.controller;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.http.MediaType.APPLICATION_JSON;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.prodwatch.api.dto.movement.StockMovementCreate;
import com.prodwatch.api.dto.product.ProductCreate;
import com.prodwatch.api.dto.transaction.CartItemDto;
import com.prodwatch.api.dto.transaction.TransactionCreate;
import com.prodwatch.api.dto.warehouse.WarehouseCreate;
import com.prodwatch.api.dto.warehouse.WarehouseUpdate;
import com.prodwatch.api.entity.AppRole;
import com.prodwatch.api.entity.Product;
import com.prodwatch.api.entity.StockMovementType;
import com.prodwatch.api.entity.Warehouse;
import com.prodwatch.api.repository.AuditEntryRepository;
import com.prodwatch.api.repository.EcosystemRepository;
import com.prodwatch.api.repository.ProductRepository;
import com.prodwatch.api.repository.ProfileRepository;
import com.prodwatch.api.repository.UserRoleRepository;
import com.prodwatch.api.repository.WarehouseRepository;
import com.prodwatch.api.support.AbstractIntegrationTest;
import com.prodwatch.api.support.TestFixtures;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Transactional
class ApiIntegrationTest extends AbstractIntegrationTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private ProfileRepository profileRepository;

    @Autowired
    private UserRoleRepository userRoleRepository;

    @Autowired
    private EcosystemRepository ecosystemRepository;

    @Autowired
    private WarehouseRepository warehouseRepository;

    @Autowired
    private ProductRepository productRepository;

    @Autowired
    private AuditEntryRepository auditEntryRepository;

    private UUID warehouseId;

    @BeforeEach
    void setUp() {
        TestFixtures.seedUser(profileRepository, userRoleRepository, ecosystemRepository, TestFixtures.ADMIN_ID, AppRole.admin);
        TestFixtures.seedUser(profileRepository, userRoleRepository, ecosystemRepository, TestFixtures.WORKER_ID, AppRole.warehouse_worker);
        TestFixtures.seedUser(profileRepository, userRoleRepository, ecosystemRepository, TestFixtures.CASHIER_ID, AppRole.cashier);
        warehouseId = TestFixtures.saveWarehouse(warehouseRepository, ecosystemRepository, "Main WH", "Floor 1").getId();
        assignWarehouse(warehouseId, TestFixtures.WORKER_ID, TestFixtures.CASHIER_ID);
    }

    @Test
    void validJwtIsAccepted() throws Exception {
        mockMvc.perform(get("/api/v1/products").header("Authorization", TestFixtures.bearerHeader(TestFixtures.WORKER_ID)))
                .andExpect(status().isOk());
    }

    @Test
    void inactiveUserJwtIsRejected() throws Exception {
        UUID inactiveId = UUID.fromString("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
        TestFixtures.saveProfile(
                profileRepository, ecosystemRepository, inactiveId, "inactive@test.local", "Inactive User", false);
        userRoleRepository.save(new com.prodwatch.api.entity.UserRole(
                profileRepository.findById(inactiveId).orElseThrow(), AppRole.cashier));

        mockMvc.perform(get("/api/v1/products").header("Authorization", TestFixtures.bearerHeader(inactiveId)))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void corsPreflightAllowsConfiguredOrigin() throws Exception {
        mockMvc.perform(options("/api/v1/products")
                        .header("Origin", "http://localhost:8080")
                        .header("Access-Control-Request-Method", "GET"))
                .andExpect(status().isOk())
                .andExpect(header().string("Access-Control-Allow-Origin", "http://localhost:8080"));
    }

    @Test
    void productCrudIncludesComputedStock() throws Exception {
        ProductCreate create = new ProductCreate(
                "Test Mug",
                "MUG-001",
                "Kitchen",
                new BigDecimal("12.00"),
                null,
                warehouseId,
                2,
                List.of());

        MvcResult created = mockMvc.perform(post("/api/v1/products")
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.WORKER_ID))
                        .contentType(APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(create)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.stock").value(0))
                .andReturn();

        UUID productId = UUID.fromString(
                objectMapper.readTree(created.getResponse().getContentAsString()).get("id").asText());

        seedStock(productId, 15);

        mockMvc.perform(get("/api/v1/products/{id}", productId)
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.WORKER_ID)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.stock").value(15));

        mockMvc.perform(patch("/api/v1/products/{id}", productId)
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.WORKER_ID))
                        .contentType(APPLICATION_JSON)
                        .content("{\"name\":\"Updated Mug\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.name").value("Updated Mug"));
    }

    @Test
    void warehouseCrudWorks() throws Exception {
        WarehouseCreate create = new WarehouseCreate("East Hub", "Building 2");

        MvcResult created = mockMvc.perform(post("/api/v1/warehouses")
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.ADMIN_ID))
                        .contentType(APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(create)))
                .andExpect(status().isCreated())
                .andReturn();

        UUID id = UUID.fromString(
                objectMapper.readTree(created.getResponse().getContentAsString()).get("id").asText());
        assignWarehouse(id, TestFixtures.WORKER_ID);

        mockMvc.perform(get("/api/v1/warehouses/{id}", id)
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.WORKER_ID)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.name").value("East Hub"));

        mockMvc.perform(patch("/api/v1/warehouses/{id}", id)
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.ADMIN_ID))
                        .contentType(APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(new WarehouseUpdate("East Hub Updated", "B2"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.location").value("B2"));
    }

    @Test
    void outMovementRejectedWhenInsufficientStock() throws Exception {
        Product product = productRepository.save(Product.create(
                "Low stock", "LOW-001", "general", BigDecimal.TEN, warehouseRepository.findById(warehouseId).orElseThrow(), 1, new String[0]));

        StockMovementCreate out = new StockMovementCreate(
                StockMovementType.OUT, product.getId(), 5, warehouseId, null, null, "Test Customer", null);

        mockMvc.perform(post("/api/v1/stock-movements")
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.WORKER_ID))
                        .contentType(APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(out)))
                .andExpect(status().isConflict());
    }

    @Test
    void transferValidatesSourceWarehouseStock() throws Exception {
        Product product = productRepository.save(Product.create(
                "Transfer item",
                "TRF-001",
                "general",
                BigDecimal.TEN,
                warehouseRepository.findById(warehouseId).orElseThrow(),
                1,
                new String[0]));
        UUID destId = TestFixtures.saveWarehouse(warehouseRepository, ecosystemRepository, "Dest", "D1").getId();
        assignWarehouse(destId, TestFixtures.WORKER_ID);

        seedStock(product.getId(), 3);

        StockMovementCreate transfer = new StockMovementCreate(
                StockMovementType.TRANSFER, product.getId(), 5, warehouseId, destId, null, null, null);

        mockMvc.perform(post("/api/v1/stock-movements")
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.WORKER_ID))
                        .contentType(APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(transfer)))
                .andExpect(status().isConflict());
    }

    @Test
    void auditEntryCreatedOnProductCreate() throws Exception {
        long before = auditEntryRepository.count();

        ProductCreate create = new ProductCreate(
                "Audited", "AUD-001", "general", new BigDecimal("1.00"),
                null, warehouseId, 0, List.of());

        mockMvc.perform(post("/api/v1/products")
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.WORKER_ID))
                        .contentType(APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(create)))
                .andExpect(status().isCreated());

        assertThat(auditEntryRepository.count()).isGreaterThan(before);
        assertThat(auditEntryRepository.findAll().stream()
                        .anyMatch(e -> "PRODUCT_CREATED".equals(e.getAction())))
                .isTrue();
    }

    @Test
    void checkoutCreatesTransactionAndDeductsStock() throws Exception {
        Product product = productRepository.save(Product.create(
                "POS",
                "POS-INT-001",
                "general",
                new BigDecimal("10.00"),
                warehouseRepository.findById(warehouseId).orElseThrow(),
                1,
                new String[0]));
        seedStock(product.getId(), 10);

        TransactionCreate checkout = new TransactionCreate(
                List.of(new CartItemDto(
                        product.getId(), product.getName(), product.getSku(), 2, product.getPrice(), warehouseId)),
                new BigDecimal("20.00"),
                new BigDecimal("3.20"),
                new BigDecimal("23.20"));

        mockMvc.perform(post("/api/v1/transactions")
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.CASHIER_ID))
                        .contentType(APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(checkout)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.total").value(23.20));

        mockMvc.perform(get("/api/v1/products/{id}", product.getId())
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.CASHIER_ID)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.stock").value(8));
    }

    @Test
    void checkoutOversellReturns409() throws Exception {
        Product product = productRepository.save(Product.create(
                "Oversell",
                "OVER-001",
                "general",
                new BigDecimal("10.00"),
                warehouseRepository.findById(warehouseId).orElseThrow(),
                1,
                new String[0]));
        seedStock(product.getId(), 1);

        TransactionCreate checkout = new TransactionCreate(
                List.of(new CartItemDto(
                        product.getId(), product.getName(), product.getSku(), 5, product.getPrice(), warehouseId)),
                new BigDecimal("50.00"),
                new BigDecimal("8.00"),
                new BigDecimal("58.00"));

        mockMvc.perform(post("/api/v1/transactions")
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.CASHIER_ID))
                        .contentType(APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(checkout)))
                .andExpect(status().isConflict());
    }

    @Test
    void cashierAndAdminCanListTransactions() throws Exception {
        mockMvc.perform(get("/api/v1/transactions")
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.CASHIER_ID)))
                .andExpect(status().isOk());

        mockMvc.perform(get("/api/v1/transactions")
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.ADMIN_ID)))
                .andExpect(status().isOk());
    }

    @Test
    void settingsGetWithoutAuthReturns401() throws Exception {
        mockMvc.perform(get("/api/v1/settings")).andExpect(status().isUnauthorized());
    }

    @Test
    void settingsGetAllowedForCashier() throws Exception {
        mockMvc.perform(get("/api/v1/settings")
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.CASHIER_ID)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.taxRate").value(0.16))
                .andExpect(jsonPath("$.taxLabel").value("VAT"));
    }

    @Test
    void settingsPatchForbiddenForCashier() throws Exception {
        mockMvc.perform(patch("/api/v1/settings")
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.CASHIER_ID))
                        .contentType(APPLICATION_JSON)
                        .content("{\"taxRate\":0.10}"))
                .andExpect(status().isForbidden());
    }

    @Test
    void settingsPatchForbiddenForWorker() throws Exception {
        mockMvc.perform(patch("/api/v1/settings")
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.WORKER_ID))
                        .contentType(APPLICATION_JSON)
                        .content("{\"taxRate\":0.10}"))
                .andExpect(status().isForbidden());
    }

    @Test
    void settingsPatchAllowedForAdmin() throws Exception {
        mockMvc.perform(patch("/api/v1/settings")
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.ADMIN_ID))
                        .contentType(APPLICATION_JSON)
                        .content("{\"taxRate\":0.10,\"taxLabel\":\"GST\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.taxRate").value(0.10))
                .andExpect(jsonPath("$.taxLabel").value("GST"));
    }

    @Test
    void regionalSettingsAcceptAnIndependentBaseCurrency() throws Exception {
        mockMvc.perform(patch("/api/v1/settings")
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.ADMIN_ID))
                        .contentType(APPLICATION_JSON)
                        .content("""
                                {"businessCountry":"VE","baseCurrency":"USD",
                                 "businessTimeZone":"America/Caracas","salesEnabled":false}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.salesEnabled").value(false));
        mockMvc.perform(get("/api/v1/settings")
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.CASHIER_ID)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.businessCountry").value("VE"))
                .andExpect(jsonPath("$.baseCurrency").value("USD"))
                .andExpect(jsonPath("$.businessTimeZone").value("America/Caracas"))
                .andExpect(jsonPath("$.salesEnabled").value(false));
    }

    @ParameterizedTest
    @CsvSource({"businessCountry,XX", "baseCurrency,ZZZ", "businessTimeZone,Europe/Nowhere",
            "businessTimeZone,+02:00"})
    void settingsPatchRejectsInvalidRegion(String field, String value) throws Exception {
        mockMvc.perform(patch("/api/v1/settings")
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.ADMIN_ID))
                        .contentType(APPLICATION_JSON)
                        .content(objectMapper.writeValueAsBytes(Map.of(field, value))))
                .andExpect(status().isBadRequest());
    }

    @Test
    void settingsPatchRejectsInvalidTaxRate() throws Exception {
        mockMvc.perform(patch("/api/v1/settings")
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.ADMIN_ID))
                        .contentType(APPLICATION_JSON)
                        .content("{\"taxRate\":1.5}"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void settingsPatchRejectsInvalidEmail() throws Exception {
        mockMvc.perform(patch("/api/v1/settings")
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.ADMIN_ID))
                        .contentType(APPLICATION_JSON)
                        .content("{\"contactEmail\":\"not-an-email\"}"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void checkoutUsesUpdatedTaxRate() throws Exception {
        mockMvc.perform(patch("/api/v1/settings")
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.ADMIN_ID))
                        .contentType(APPLICATION_JSON)
                        .content("{\"taxRate\":0.10}"))
                .andExpect(status().isOk());

        Product product = productRepository.save(Product.create(
                "Tax test",
                "TAX-001",
                "general",
                new BigDecimal("10.00"),
                warehouseRepository.findById(warehouseId).orElseThrow(),
                1,
                new String[0]));
        seedStock(product.getId(), 10);

        TransactionCreate checkout = new TransactionCreate(
                List.of(new CartItemDto(
                        product.getId(), product.getName(), product.getSku(), 2, product.getPrice(), warehouseId)),
                new BigDecimal("20.00"),
                new BigDecimal("2.00"),
                new BigDecimal("22.00"));

        mockMvc.perform(post("/api/v1/transactions")
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.CASHIER_ID))
                        .contentType(APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(checkout)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.tax").value(2.00))
                .andExpect(jsonPath("$.total").value(22.00));
    }

    @Test
    void currencyRegistryRequiresAuthenticationAndIncludesAllMonetaryPrecisions() throws Exception {
        mockMvc.perform(get("/api/v1/settings/currencies")).andExpect(status().isUnauthorized());
        var response = mockMvc.perform(get("/api/v1/settings/currencies")
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.WORKER_ID)))
                .andExpect(status().isOk()).andReturn().getResponse();
        var units = new java.util.TreeMap<String, Integer>();
        objectMapper.readTree(response.getContentAsByteArray()).forEach(unit ->
                units.put(unit.get("code").asText(), unit.get("minorUnits").intValue()));
        assertThat(units).containsEntry("JPY", 0).containsEntry("VES", 2).containsEntry("KWD", 3)
                .containsEntry("CLF", 4).containsEntry("UYW", 4).containsEntry("XCG", 2)
                .containsEntry("XAD", 2).doesNotContainKeys("XXX", "XAU", "ZZZ");
    }

    @ParameterizedTest
    @CsvSource({"JPY,5,1,6", "KWD,1.235,0.124,1.359", "UYW,1.2345,0.1235,1.3580"})
    void pricesAndReceiptsRetainDenominationAcrossSettingsChanges(
            String currency, BigDecimal price, BigDecimal tax, BigDecimal total) throws Exception {
        String admin = TestFixtures.bearerHeader(TestFixtures.ADMIN_ID);
        updateSettings(Map.of("baseCurrency", currency, "taxRate", 0.1));
        ProductCreate create = new ProductCreate("Regional", "REG-1", "general", price, null, warehouseId, 0, List.of());
        var response = mockMvc.perform(post("/api/v1/products").header("Authorization", admin)
                        .contentType(APPLICATION_JSON).content(objectMapper.writeValueAsBytes(create)))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.priceCurrency").value(currency))
                .andReturn().getResponse();
        UUID id = UUID.fromString(objectMapper.readTree(response.getContentAsByteArray()).get("id").asText());
        seedStock(id, 2);
        updateSettings(Map.of("baseCurrency", "EUR"));
        mockMvc.perform(patch("/api/v1/products/{id}", id).header("Authorization", admin)
                        .contentType(APPLICATION_JSON).content(objectMapper.writeValueAsBytes(Map.of("priceCurrency", "EUR"))))
                .andExpect(status().isUnprocessableEntity());
        mockMvc.perform(patch("/api/v1/products/{id}", id).header("Authorization", admin)
                        .contentType(APPLICATION_JSON).content(objectMapper.writeValueAsBytes(Map.of("price", price.add(new BigDecimal("0.00001"))))))
                .andExpect(status().isUnprocessableEntity());
        CartItemDto line = new CartItemDto(id, "Regional", "REG-1", 1, price, warehouseId);
        var checkout = new TransactionCreate(List.of(line), price, tax, total, currency);
        var sale = mockMvc.perform(post("/api/v1/transactions").header("Authorization", admin)
                        .contentType(APPLICATION_JSON).content(objectMapper.writeValueAsBytes(checkout)))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.currency").value(currency))
                .andExpect(jsonPath("$.total").value(total.doubleValue())).andReturn().getResponse();
        String saleId = objectMapper.readTree(sale.getContentAsByteArray()).get("id").asText();
        mockMvc.perform(patch("/api/v1/products/{id}", id).header("Authorization", admin)
                        .contentType(APPLICATION_JSON).content(objectMapper.writeValueAsBytes(Map.of("priceCurrency", "EUR", "price", 5))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.priceCurrency").value("EUR"));
        mockMvc.perform(post("/api/v1/transactions").header("Authorization", admin)
                        .contentType(APPLICATION_JSON).content(objectMapper.writeValueAsBytes(checkout)))
                .andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.code").value("CART_PRICE_CHANGED"));
        mockMvc.perform(get("/api/v1/transactions/{id}", saleId).header("Authorization", admin))
                .andExpect(status().isOk()).andExpect(jsonPath("$.currency").value(currency));
        TestFixtures.seedUserInEcosystem(profileRepository, userRoleRepository,
                TestFixtures.otherEcosystem(ecosystemRepository), TestFixtures.OTHER_ADMIN_ID, AppRole.admin);
        mockMvc.perform(get("/api/v1/transactions/{id}", saleId)
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.OTHER_ADMIN_ID)))
                .andExpect(status().isNotFound());
    }

    @Test
    void mixedOrDisabledCheckoutLeavesStockUnchanged() throws Exception {
        String admin = TestFixtures.bearerHeader(TestFixtures.ADMIN_ID);
        Warehouse warehouse = warehouseRepository.findById(warehouseId).orElseThrow();
        var lines = new java.util.ArrayList<CartItemDto>();
        for (String code : List.of("USD", "JPY")) {
            Product product = Product.create(code, code, "General", BigDecimal.ONE, warehouse, 0, new String[0]);
            product.setPriceCurrency(code);
            productRepository.save(product);
            seedStock(product.getId(), 1);
            lines.add(new CartItemDto(product.getId(), code, code, 1, BigDecimal.ONE, warehouseId));
        }
        var mixed = new TransactionCreate(lines, new BigDecimal("2"), BigDecimal.ZERO, new BigDecimal("2"));
        mockMvc.perform(post("/api/v1/transactions").header("Authorization", admin)
                        .contentType(APPLICATION_JSON).content(objectMapper.writeValueAsBytes(mixed)))
                .andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.code").value("CART_PRICE_CHANGED"));
        updateSettings(Map.of("salesEnabled", false));
        var single = new TransactionCreate(List.of(lines.get(0)), BigDecimal.ONE, new BigDecimal(".16"), new BigDecimal("1.16"));
        mockMvc.perform(post("/api/v1/transactions").header("Authorization", admin)
                        .contentType(APPLICATION_JSON).content(objectMapper.writeValueAsBytes(single)))
                .andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.code").value("SALES_DISABLED"));
        for (CartItemDto line : lines) {
            mockMvc.perform(get("/api/v1/products/{id}", line.productId()).header("Authorization", admin))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.stock").value(1));
        }
    }

    private void updateSettings(Map<String, Object> patch) throws Exception {
        mockMvc.perform(patch("/api/v1/settings")
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.ADMIN_ID))
                        .contentType(APPLICATION_JSON).content(objectMapper.writeValueAsBytes(patch)))
                .andExpect(status().isOk());
    }

    private void seedStock(UUID productId, int qty) throws Exception {
        StockMovementCreate in =
                new StockMovementCreate(StockMovementType.IN, productId, qty, null, warehouseId, "Test Supplier", null, "seed");
        mockMvc.perform(post("/api/v1/stock-movements")
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.WORKER_ID))
                        .contentType(APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(in)))
                .andExpect(status().isCreated());
    }
}
