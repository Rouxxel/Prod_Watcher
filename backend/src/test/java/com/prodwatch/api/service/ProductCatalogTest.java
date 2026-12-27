package com.prodwatch.api.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.http.MediaType.APPLICATION_JSON;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

import com.prodwatch.api.dto.movement.StockMovementCreate;
import com.prodwatch.api.dto.product.ProductCreate;
import com.prodwatch.api.dto.product.CatalogSort;
import com.prodwatch.api.dto.product.ProductResponse;
import com.prodwatch.api.dto.product.ProductUnits;
import com.prodwatch.api.dto.product.ProductUpdate;
import com.prodwatch.api.dto.product.SupplierPartInput;
import com.prodwatch.api.dto.product.SupplierPartReference;
import com.prodwatch.api.entity.AppRole;
import com.prodwatch.api.entity.Ecosystem;
import com.prodwatch.api.entity.Product;
import com.prodwatch.api.entity.ProductUnit;
import com.prodwatch.api.entity.StockMovementType;
import com.prodwatch.api.entity.Warehouse;
import com.prodwatch.api.error.BusinessRuleException;
import com.prodwatch.api.error.ResourceNotFoundException;
import com.prodwatch.api.repository.EcosystemRepository;
import com.prodwatch.api.repository.ProductRepository;
import com.prodwatch.api.repository.ProfileRepository;
import com.prodwatch.api.repository.UserRoleRepository;
import com.prodwatch.api.repository.WarehouseRepository;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.support.AbstractIntegrationTest;
import com.prodwatch.api.support.TestFixtures;

import jakarta.persistence.EntityManager;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Transactional
class ProductCatalogTest extends AbstractIntegrationTest {

    @Autowired
    private ProductService products;

    @Autowired
    private StockMovementService movements;

    @Autowired
    private ProductRepository productRepository;

    @Autowired
    private WarehouseRepository warehouses;

    @Autowired
    private EcosystemRepository ecosystems;

    @Autowired
    private ProfileRepository profiles;

    @Autowired
    private UserRoleRepository roles;

    @Autowired
    private EntityManager entityManager;

    @Autowired
    private MockMvc mvc;

    private final CurrentUser worker = TestFixtures.currentUser(TestFixtures.WORKER_ID, AppRole.warehouse_worker);

    private Warehouse warehouse;

    @BeforeEach
    void setUp() {
        TestFixtures.seedUser(profiles, roles, ecosystems, TestFixtures.WORKER_ID, AppRole.warehouse_worker);
        warehouse = TestFixtures.saveWarehouse(warehouses, ecosystems, "Main", "Fixture");
        assignWarehouse(warehouse.getId(), TestFixtures.WORKER_ID);
    }

    @Test
    void generatesBoundedUniqueSkusAndPreservesExistingAssignments() throws Exception {
        var existing = products.create(new ProductCreate("Existing", "PANADERIA-CAFE", "Other",
                BigDecimal.ONE, "USD", warehouse.getId(), 0, List.of()), worker);
        var accented = products.create(new ProductCreate("Café", null, "Panadería",
                BigDecimal.ONE, "USD", warehouse.getId(), 0, List.of()), worker);
        assertThat(accented.sku()).isEqualTo("PANADERIA-CAFE-2");
        var longProduct = new ProductCreate("é".repeat(255), "  ", "Á".repeat(128),
                BigDecimal.ONE, "USD", warehouse.getId(), 0, List.of());
        var firstLong = products.create(longProduct, worker);
        var secondLong = products.create(longProduct, worker);
        assertThat(firstLong.sku()).hasSize(64);
        assertThat(secondLong.sku()).hasSize(64).endsWith("-2").isNotEqualTo(firstLong.sku());
        var punctuation = products.create(new ProductCreate("!?", "", "!?@",
                BigDecimal.ONE, "USD", warehouse.getId(), 0, List.of()), worker);
        assertThat(punctuation.sku()).isEqualTo("ITEM");

        var renamed = products.update(accented.id(),
                new ProductUpdate("Coffee", null, "Drinks", null, null, null, null, null), worker);
        assertThat(renamed.sku()).isEqualTo(accented.sku());
        assertThat(products.update(renamed.id(),
                new ProductUpdate(null, "MY-CAFE", null, null, null, null, null, null), worker).sku())
                .isEqualTo("MY-CAFE");
        assertThatThrownBy(() -> products.update(renamed.id(),
                new ProductUpdate(null, existing.sku(), null, null, null, null, null, null), worker))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        ex -> assertThat(ex.getCode()).isEqualTo("SKU_ALREADY_EXISTS"));
    }

    @Test
    void productCreateApiAcceptsOmittedSkuAndRejectsBlankNamesAndExplicitDuplicates() throws Exception {
        var body = """
                {"name":"%s","category":"Drinks","price":1,"priceCurrency":"USD",
                 "warehouseId":"%s","images":[]%s}
                """;
        String token = TestFixtures.bearerHeader(TestFixtures.WORKER_ID);
        mvc.perform(post("/api/v1/products").header("Authorization", token).contentType(APPLICATION_JSON)
                        .content(body.formatted("Café", warehouse.getId(), "")))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.sku").value("DRINKS-CAFE"));
        mvc.perform(post("/api/v1/products").header("Authorization", token).contentType(APPLICATION_JSON)
                        .content(body.formatted("Different", warehouse.getId(), ",\"sku\":\"DRINKS-CAFE\"")))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("SKU_ALREADY_EXISTS"));
        mvc.perform(post("/api/v1/products").header("Authorization", token).contentType(APPLICATION_JSON)
                        .content(body.formatted("  ", warehouse.getId(), "")))
                .andExpect(status().isBadRequest());
    }

    @Test
    void stockSummaryUsesAssignedSitesAndKeepsPriceCurrenciesSeparate() throws Exception {
        TestFixtures.seedUser(profiles, roles, ecosystems, TestFixtures.ADMIN_ID, AppRole.admin);
        var admin = TestFixtures.currentUser(TestFixtures.ADMIN_ID, AppRole.admin);
        var remote = TestFixtures.saveWarehouse(warehouses, ecosystems, "Remote", "Fixture");
        var first = products.create(new ProductCreate("First", "FIRST", "Fixtures", BigDecimal.TEN,
                "USD", warehouse.getId(), 3, List.of()), admin);
        var second = products.create(new ProductCreate("Second", "SECOND", "Fixtures", BigDecimal.ONE,
                "EUR", remote.getId(), 3, List.of()), admin);
        movements.create(new StockMovementCreate(StockMovementType.IN, first.id(), 2,
                null, warehouse.getId(), "Fixture", null, null), admin);
        movements.create(new StockMovementCreate(StockMovementType.IN, first.id(), 4,
                null, remote.getId(), "Fixture", null, null), admin);
        movements.create(new StockMovementCreate(StockMovementType.IN, second.id(), 5,
                null, remote.getId(), "Fixture", null, null), admin);

        var other = TestFixtures.otherEcosystem(ecosystems);
        var foreign = TestFixtures.saveWarehouse(warehouses, other, "Foreign", "Fixture");
        productRepository.saveAndFlush(Product.create("Foreign", "FOREIGN", "Fixtures", BigDecimal.TEN,
                foreign, 3, new String[0]));

        mvc.perform(get("/api/v1/products/stock-summary").header("Authorization",
                        TestFixtures.bearerHeader(TestFixtures.ADMIN_ID)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(2))
                .andExpect(jsonPath("$[0].currency").value("EUR"))
                .andExpect(jsonPath("$[0].value").value(5))
                .andExpect(jsonPath("$[0].lowStock").value(0))
                .andExpect(jsonPath("$[1].currency").value("USD"))
                .andExpect(jsonPath("$[1].value").value(60))
                .andExpect(jsonPath("$[1].lowStock").value(0));
        mvc.perform(get("/api/v1/products/stock-summary").header("Authorization",
                        TestFixtures.bearerHeader(TestFixtures.WORKER_ID)))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].value").value(0))
                .andExpect(jsonPath("$[0].lowStock").value(1))
                .andExpect(jsonPath("$[1].value").value(20))
                .andExpect(jsonPath("$[1].lowStock").value(1));
    }

    @Test
    void catalogPagesKeepTiesStableAndFilterBeforeTakingThePage() throws Exception {
        var remote = TestFixtures.saveWarehouse(warehouses, ecosystems, "Remote", "Fixture");
        var admin = TestFixtures.currentUser(TestFixtures.ADMIN_ID, AppRole.admin);
        TestFixtures.seedUser(profiles, roles, ecosystems, TestFixtures.ADMIN_ID, AppRole.admin);
        var first = products.create(create("PAGE_%1", warehouse, ProductUnits.PIECES), worker);
        var second = products.create(create("PAGE_%2", remote,
                new ProductUnits(ProductUnit.PIECE, 0, null, "00991", null)), admin);
        products.create(create("PAGE_AX3", remote, ProductUnits.PIECES), admin);
        movements.create(new StockMovementCreate(StockMovementType.IN, second.id(), 3,
                null, warehouse.getId(), "Fixture", null, null), worker);
        var other = TestFixtures.otherEcosystem(ecosystems);
        var foreign = TestFixtures.saveWarehouse(warehouses, other, "Elsewhere", "Fixture");
        productRepository.saveAndFlush(Product.create("Sample", "PAGE_%1", "GENERAL", BigDecimal.ONE,
                foreign, 0, new String[0]));
        entityManager.flush();
        entityManager.clear();

        var a = products.search("GENERAL", "page", false, warehouse.getId(), CatalogSort.NAME, 0, 1, worker);
        var b = products.search("GENERAL", "page", false, warehouse.getId(), CatalogSort.NAME, 1, 1, worker);
        assertThat(a.total()).isEqualTo(2);
        assertThat(List.of(a.content().get(0).id(), b.content().get(0).id()))
                .containsExactlyInAnyOrder(first.id(), second.id());
        assertThat(products.search("general", "page_%", true, warehouse.getId(), CatalogSort.SKU, 0, 5, worker)
                .content()).extracting(ProductResponse::id).containsExactly(first.id());
        assertThat(products.search(null, "PAGE", false, null, CatalogSort.SKU, 0, 10, worker).total()).isEqualTo(3);
        assertThat(products.search(null, "%", false, null, CatalogSort.SKU, 0, 10, worker).total()).isEqualTo(2);
        assertThat(products.search(null, null, false, warehouse.getId(), CatalogSort.NAME, Integer.MAX_VALUE, 100,
                worker).content()).isEmpty();

        String token = TestFixtures.bearerHeader(TestFixtures.WORKER_ID);
        mvc.perform(get("/api/v1/products/search").header("Authorization", token)
                        .param("warehouseId", warehouse.getId().toString()).param("sort", "SKU"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(2))
                .andExpect(jsonPath("$.content[1].units.baseBarcode").value("00991"))
                .andExpect(jsonPath("$.content[1].warehouseId").isEmpty())
                .andExpect(jsonPath("$.content[1].stock").value(3));
        mvc.perform(get("/api/v1/products/search").header("Authorization", token)
                        .param("warehouseId", remote.getId().toString())).andExpect(status().isNotFound());
        mvc.perform(get("/api/v1/products/search").header("Authorization", token).param("size", "101"))
                .andExpect(status().isUnprocessableEntity());
    }

    @Test
    void existingProductsKeepTheirBaseUnitEvenAfterStockReturnsToZero() {
        UUID id = productRepository.saveAndFlush(Product.create(
                "Sample", "LEGACY", "general", BigDecimal.TEN, warehouse, 0, new String[0])).getId();
        movements.create(new StockMovementCreate(
                StockMovementType.IN, id, 8, null, warehouse.getId(), "Supplier", null, null), worker);
        ProductResponse received = products.get(id, worker);
        assertThat(received.stock()).isEqualByComparingTo("8");
        assertThat(received.units()).isEqualTo(ProductUnits.PIECES);

        movements.create(new StockMovementCreate(
                StockMovementType.OUT, id, 8, warehouse.getId(), null, null, "Customer", null), worker);
        assertThat(products.get(id, worker).stock()).isZero();
        assertThatThrownBy(() -> products.update(id, update(new ProductUnits(ProductUnit.KG, 3, null, null, null)), worker))
                .isInstanceOf(BusinessRuleException.class)
                .hasMessageContaining("base unit is fixed");
    }

    @Test
    void supplierLookupUsesLiteralPartsWithinTheWorkspace() throws Exception {
        var refs = List.of(new SupplierPartInput("EMPI", "0012-AB"),
                new SupplierPartInput("empi", "0012-ab"), new SupplierPartInput("Otro", "0012-AB"));
        var units = new ProductUnits(ProductUnit.PIECE, 0, BigDecimal.TEN, "0012-AB", "012-AB");
        var first = products.create(new ProductCreate("Adapter", "ADAPTER", "general", BigDecimal.TEN,
                "USD", warehouse.getId(), 0, List.of(), units, null, refs), worker);
        var supplier = first.supplierReferences().get(0).supplierId();
        assertThat(first.supplierReferences()).extracting(SupplierPartReference::supplierName)
                .containsExactly("EMPI", "EMPI", "Otro");
        assertThat(first.supplierReferences().get(1).supplierId()).isEqualTo(supplier);
        assertThat(products.findBySupplierPart(supplier, "0012-AB", worker)).contains(first.id());
        assertThat(products.findBySupplierPart(supplier, "0012-ab", worker)).contains(first.id());
        assertThat(products.findBySupplierPart(supplier, "012-AB", worker)).isEmpty();
        assertThat(products.findBySupplierPart(supplier, "0012-AB ", worker)).isEmpty();
        assertThat(products.getByBarcode("0012-AB", null, worker).product().id()).isEqualTo(first.id());

        Ecosystem other = TestFixtures.otherEcosystem(ecosystems);
        TestFixtures.seedUserInEcosystem(profiles, roles, other, TestFixtures.OTHER_ADMIN_ID, AppRole.admin);
        var otherAdmin = TestFixtures.currentUser(TestFixtures.OTHER_ADMIN_ID, other.getId(), AppRole.admin);
        var otherWarehouse = TestFixtures.saveWarehouse(warehouses, other, "Other", "Fixture");
        var foreign = products.create(new ProductCreate("Other adapter", "ADAPTER", "general", BigDecimal.ONE,
                "USD", otherWarehouse.getId(), 0, List.of(), null, null, refs.subList(0, 1)), otherAdmin);
        var otherSupplier = foreign.supplierReferences().get(0).supplierId();
        assertThat(otherSupplier).isNotEqualTo(supplier);
        assertThat(products.findBySupplierPart(supplier, "0012-AB", otherAdmin)).isEmpty();
        assertThat(products.findBySupplierPart(otherSupplier, "0012-AB", otherAdmin)).contains(foreign.id());

        var token = TestFixtures.bearerHeader(TestFixtures.WORKER_ID);
        mvc.perform(patch("/api/v1/products/{id}", first.id()).header("Authorization", token)
                        .contentType(APPLICATION_JSON).content("{\"price\":24}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.sku").value("ADAPTER"))
                .andExpect(jsonPath("$.supplierReferences[0].partNumber").value("0012-AB"))
                .andExpect(jsonPath("$.units.baseBarcode").value("0012-AB"));
        assertThat(products.findBySupplierPart(supplier, "0012-AB", worker)).contains(first.id());
        var changed = products.get(first.id(), worker);
        assertThat(changed.price()).isEqualByComparingTo("24");
        assertThat(changed.stock()).isZero();

        mvc.perform(patch("/api/v1/products/{id}", first.id()).header("Authorization", token)
                        .contentType(APPLICATION_JSON)
                        .content("""
                                {"supplierReferences":[{"supplierName":"EMPI","partNumber":12}]}
                                """))
                .andExpect(status().isBadRequest());
        for (int attempt = 0; attempt < 2; attempt++) {
            mvc.perform(patch("/api/v1/products/{id}", first.id()).header("Authorization", token)
                            .contentType(APPLICATION_JSON).content("{\"supplierReferences\":[]}"))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.supplierReferences").isEmpty());
        }
        assertThat(products.findBySupplierPart(supplier, "0012-AB", worker)).isEmpty();
    }

    @Test
    void duplicateSupplierPartReturnsAProductConflictCode() throws Exception {
        products.create(new ProductCreate("Existing adapter", "EXISTING-ADAPTER", "general",
                BigDecimal.TEN, "USD", warehouse.getId(), 0, List.of(), null, null,
                List.of(new SupplierPartInput("EMPI", "3ERFD12432"))), worker);

        mvc.perform(post("/api/v1/products")
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.WORKER_ID))
                        .contentType(APPLICATION_JSON)
                        .content("""
                                {"name":"New adapter","sku":"NEW-ADAPTER","category":"general","price":3,
                                 "warehouseId":"%s","lowStockThreshold":6,"images":[],
                                 "supplierReferences":[{"supplierName":"Empi","partNumber":"3ERFD12432"}]}
                                """.formatted(warehouse.getId())))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("SUPPLIER_PART_ALREADY_ASSIGNED"));
    }

    @Test
    void missingProductNameReturnsAFieldSpecificCode() throws Exception {
        mvc.perform(post("/api/v1/products")
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.WORKER_ID))
                        .contentType(APPLICATION_JSON)
                        .content("""
                                {"name":"","category":"general","price":3,
                                 "warehouseId":"%s","lowStockThreshold":6,"images":[]}
                                """.formatted(warehouse.getId())))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_PRODUCT_NAME"))
                .andExpect(jsonPath("$.validationIssues[0].field").value("name"))
                .andExpect(jsonPath("$.validationIssues[0].reason").value("required"))
                .andExpect(jsonPath("$.validationIssues[0].rejectedValue").doesNotExist());
    }

    @Test
    void catalogPagesMatchLiteralSupplierPartsWithoutDuplicatingProducts() throws Exception {
        var first = products.create(new ProductCreate("Adapter", "ADAPTER", "general", BigDecimal.TEN,
                "USD", warehouse.getId(), 0, List.of(), ProductUnits.PIECES, null, List.of(
                        new SupplierPartInput("EMPI", "0012-AB_%"),
                        new SupplierPartInput("EMPI", "0012-AB_%B"),
                        new SupplierPartInput("EMPI", "OTHER"))), worker);
        TestFixtures.seedUser(profiles, roles, ecosystems, TestFixtures.ADMIN_ID, AppRole.admin);
        var admin = TestFixtures.currentUser(TestFixtures.ADMIN_ID, AppRole.admin);
        var remote = TestFixtures.saveWarehouse(warehouses, ecosystems, "Remote", "Fixture");
        var second = products.create(new ProductCreate("Bracket", "BRACKET", "general", BigDecimal.ONE,
                "USD", remote.getId(), 0, List.of(), ProductUnits.PIECES, null,
                List.of(new SupplierPartInput("Otro", "0012-AB_%"))), admin);
        var other = TestFixtures.otherEcosystem(ecosystems);
        TestFixtures.seedUserInEcosystem(profiles, roles, other, TestFixtures.OTHER_ADMIN_ID, AppRole.admin);
        var otherAdmin = TestFixtures.currentUser(TestFixtures.OTHER_ADMIN_ID, other.getId(), AppRole.admin);
        var foreignSite = TestFixtures.saveWarehouse(warehouses, other, "Foreign", "Fixture");
        products.create(new ProductCreate("Foreign", "FOREIGN", "general", BigDecimal.ONE, "USD",
                foreignSite.getId(), 0, List.of(), ProductUnits.PIECES, null,
                List.of(new SupplierPartInput("EMPI", "0012-AB_%"))), otherAdmin);

        var token = TestFixtures.bearerHeader(TestFixtures.WORKER_ID);
        mvc.perform(get("/api/v1/products/search").header("Authorization", token)
                        .param("search", "0012-ab_%").param("size", "1"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(2))
                .andExpect(jsonPath("$.content.length()").value(1))
                .andExpect(jsonPath("$.content[0].id").value(first.id().toString()))
                .andExpect(jsonPath("$.content[0].sku").value("ADAPTER"))
                .andExpect(jsonPath("$.content[0].supplierReferences").doesNotExist())
                .andExpect(jsonPath("$.content[0].matchedSupplierReferences.length()").value(2))
                .andExpect(jsonPath("$.content[0].matchedSupplierReferences[0].supplierName").value("EMPI"))
                .andExpect(jsonPath("$.content[0].matchedSupplierReferences[1].partNumber").value("0012-AB_%B"));
        mvc.perform(get("/api/v1/products/search").header("Authorization", token)
                        .param("search", "12-AB").param("size", "1").param("page", "1"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(2))
                .andExpect(jsonPath("$.content[0].id").value(second.id().toString()))
                .andExpect(jsonPath("$.content[0].warehouseId").isEmpty())
                .andExpect(jsonPath("$.content[0].matchedSupplierReferences[0].supplierName").value("Otro"));
        mvc.perform(get("/api/v1/products/search").header("Authorization", token)
                        .param("search", "_%").param("warehouseId", warehouse.getId().toString()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.content[0].id").value(first.id().toString()));
        mvc.perform(get("/api/v1/products/search").header("Authorization", token)
                        .param("search", "0012-AB").param("warehouseId", remote.getId().toString()))
                .andExpect(status().isNotFound());
        assertThat(products.search(null, "ADAPTER", false, null, CatalogSort.NAME, 0, 10, worker)
                .content().get(0).matchedSupplierReferences()).isNull();
        assertThat(products.search(null, "EMPI", false, null, CatalogSort.NAME, 0, 10, worker)
                .content()).isEmpty();
    }

    @Test
    void exactLookupUsesTenantAndBarcodeKindAndAllowsCashiersToRead() throws Exception {
        TestFixtures.seedUser(profiles, roles, ecosystems, TestFixtures.CASHIER_ID, AppRole.cashier);
        Ecosystem other = TestFixtures.otherEcosystem(ecosystems);
        TestFixtures.seedUserInEcosystem(profiles, roles, other, TestFixtures.OTHER_ADMIN_ID, AppRole.admin);
        Warehouse otherWarehouse = TestFixtures.saveWarehouse(warehouses, other, "Other", "Fixture");
        CurrentUser otherAdmin = TestFixtures.currentUser(TestFixtures.OTHER_ADMIN_ID, other.getId(), AppRole.admin);
        ProductResponse first = products.create(
                create("FIRST", warehouse, new ProductUnits(ProductUnit.KG, 3, new BigDecimal("2.500"), "00042", "00Ab")),
                worker);
        ProductResponse second = products.create(
                create("SECOND", otherWarehouse, new ProductUnits(ProductUnit.PIECE, 0, null, "00042", null)),
                otherAdmin);
        Warehouse annex = TestFixtures.saveWarehouse(warehouses, ecosystems, "Annex", "Fixture");
        assignWarehouse(annex.getId(), TestFixtures.WORKER_ID, TestFixtures.CASHIER_ID);
        movements.create(new StockMovementCreate(StockMovementType.IN, first.id(), new BigDecimal("0.875"),
                null, annex.getId(), "Supplier", null, null), worker);
        entityManager.flush();
        entityManager.clear();

        mvc.perform(get("/api/v1/products/by-barcode").param("barcode", "00042"))
                .andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/products/by-barcode")
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.CASHIER_ID)))
                .andExpect(status().isUnprocessableEntity());
        assertThat(products.getByBarcode("00042", null, otherAdmin).product().id()).isEqualTo(second.id());
        assertThatThrownBy(() -> products.getByBarcode("00Ab", null, otherAdmin)).isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(() -> products.getByBarcode("42", null, worker)).isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(() -> products.getByBarcode("00ab", null, worker)).isInstanceOf(ResourceNotFoundException.class);
        mvc.perform(get("/api/v1/products/by-barcode").param("barcode", "00042")
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.CASHIER_ID)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.product.id").value(first.id().toString()))
                .andExpect(jsonPath("$.product.units.baseBarcode").value("00042"))
                .andExpect(jsonPath("$.product.stock").value(0))
                .andExpect(jsonPath("$.kind").value("BASE"))
                .andExpect(jsonPath("$.baseUnitsPerScan").value(1));
        mvc.perform(get("/api/v1/products/by-barcode").param("barcode", "00Ab")
                        .param("warehouseId", annex.getId().toString())
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.CASHIER_ID)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.product.stock").value(0.875))
                .andExpect(jsonPath("$.kind").value("CASE"))
                .andExpect(jsonPath("$.baseUnitsPerScan").value(2.5));
    }

    @Test
    void replacingUnitsCanSwapAndRemoveBarcodeIdentities() {
        ProductResponse created = products.create(create("SWAP", warehouse,
                new ProductUnits(ProductUnit.PIECE, 0, BigDecimal.TEN, "007", "008")), worker);

        products.update(created.id(), update(null), worker);
        assertThat(products.getByBarcode("007", null, worker).kind().name()).isEqualTo("BASE");
        products.update(created.id(), update(new ProductUnits(ProductUnit.PIECE, 0, BigDecimal.TEN, "008", "007")), worker);
        assertThat(products.getByBarcode("007", null, worker).kind().name()).isEqualTo("CASE");
        products.update(created.id(), update(ProductUnits.PIECES), worker);
        entityManager.clear();

        assertThat(products.get(created.id(), worker).units()).isEqualTo(ProductUnits.PIECES);
        assertThatThrownBy(() -> products.getByBarcode("007", null, worker)).isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(() -> products.getByBarcode("008", null, worker)).isInstanceOf(ResourceNotFoundException.class);
    }

    @Test
    void workspaceCannotAssignSameBarcodeEvenAcrossKinds() {
        products.create(create("CASE", warehouse, new ProductUnits(ProductUnit.PIECE, 0, BigDecimal.TEN, null, "0008")),
                worker);
        assertThatThrownBy(() -> products.create(create("BASE", warehouse,
                        new ProductUnits(ProductUnit.PIECE, 0, null, "0008", null)), worker))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        ex -> assertThat(ex.getCode()).isEqualTo("BARCODE_ALREADY_EXISTS"));
    }

    @Test
    void oneProductCannotAssignSameBarcodeToBothKinds() {
        assertThatThrownBy(() -> products.create(create("AMBIGUOUS", warehouse,
                        new ProductUnits(ProductUnit.PIECE, 0, BigDecimal.TEN, "0008", "0008")), worker))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        ex -> assertThat(ex.getCode()).isEqualTo("BARCODE_ALREADY_EXISTS"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"0", "-1", "1.0001", "1000000000"})
    void invalidCaseConversionsAreRejected(String conversion) {
        assertThatThrownBy(() -> products.create(create("INVALID", warehouse,
                        new ProductUnits(ProductUnit.KG, 3, new BigDecimal(conversion), null, null)), worker))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        ex -> assertThat(ex.getCode()).isEqualTo("INVALID_CASE_CONVERSION"));
    }

    @ParameterizedTest
    @ValueSource(strings = {
            """
            {"baseUnit":"PIECE","quantityPrecision":0,"baseBarcode":42}
            """,
            """
            {"baseUnit":"KG","quantityPrecision":1.5}
            """
    })
    void numericBarcodesAndNonIntegerPrecisionAreRejectedAtTheHttpBoundary(String units) throws Exception {
        mvc.perform(post("/api/v1/products")
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.WORKER_ID))
                        .contentType(APPLICATION_JSON)
                        .content("""
                                {"name":"Sample","sku":"WEB","category":"general","price":10,
                                 "warehouseId":"%s","lowStockThreshold":0,"images":[],"units":%s}
                                """.formatted(warehouse.getId(), units)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));
    }

    private static ProductCreate create(String sku, Warehouse warehouse, ProductUnits units) {
        return new ProductCreate("Sample", sku, "general", BigDecimal.TEN, null, warehouse.getId(), 0, List.of(), units);
    }

    private static ProductUpdate update(ProductUnits units) {
        return new ProductUpdate(null, null, null, null, null, null, null, null, units);
    }
}
