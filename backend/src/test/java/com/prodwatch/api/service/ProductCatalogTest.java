package com.prodwatch.api.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.http.MediaType.APPLICATION_JSON;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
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
                .isInstanceOf(BusinessRuleException.class)
                .hasMessageContaining("Case conversion");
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
