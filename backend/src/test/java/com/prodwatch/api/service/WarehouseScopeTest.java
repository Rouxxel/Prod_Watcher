package com.prodwatch.api.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import com.prodwatch.api.cache.RedisCacheKeys;
import com.prodwatch.api.cache.RedisCacheService;
import com.prodwatch.api.dto.counts.PhysicalCount.Start;
import com.prodwatch.api.dto.movement.StockMovementCreate;
import com.prodwatch.api.dto.transaction.CartItemDto;
import com.prodwatch.api.dto.transaction.TransactionCreate;
import com.prodwatch.api.dto.user.WarehouseAssignments;
import com.prodwatch.api.dto.warehouse.WarehouseResponse;
import com.prodwatch.api.entity.AppRole;
import com.prodwatch.api.entity.Product;
import com.prodwatch.api.entity.StockMovementType;
import com.prodwatch.api.entity.Warehouse;
import com.prodwatch.api.error.ResourceNotFoundException;
import com.prodwatch.api.repository.EcosystemRepository;
import com.prodwatch.api.repository.ProductRepository;
import com.prodwatch.api.repository.ProfileRepository;
import com.prodwatch.api.repository.UserRoleRepository;
import com.prodwatch.api.repository.WarehouseRepository;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.support.AbstractIntegrationTest;
import com.prodwatch.api.support.TestFixtures;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest
@ActiveProfiles("test")
@Transactional
class WarehouseScopeTest extends AbstractIntegrationTest {
    @Autowired private ProfileRepository profiles;
    @Autowired private UserRoleRepository roles;
    @Autowired private EcosystemRepository ecosystems;
    @Autowired private WarehouseRepository warehouses;
    @Autowired private ProductRepository products;
    @Autowired private WarehouseService warehouseService;
    @Autowired private ProductService catalog;
    @Autowired private WarehouseAssignmentService assignments;
    @Autowired private StockMovementService movements;
    @Autowired private StockCountService counts;
    @Autowired private TransactionService sales;
    @Autowired private AuditQueryService audit;
    @MockBean private RedisCacheService cache;

    private final CurrentUser admin = TestFixtures.currentUser(TestFixtures.ADMIN_ID, AppRole.admin);
    private final CurrentUser worker = TestFixtures.currentUser(TestFixtures.WORKER_ID, AppRole.warehouse_worker);
    private final CurrentUser manager = TestFixtures.currentUser(TestFixtures.MANAGER_ID, AppRole.warehouse_manager);
    private final CurrentUser cashier = TestFixtures.currentUser(TestFixtures.CASHIER_ID, AppRole.cashier);
    private Warehouse north;
    private Warehouse south;
    private Product product;

    @BeforeEach
    void setup() {
        for (CurrentUser user : List.of(admin, worker, manager, cashier))
            TestFixtures.seedUser(profiles, roles, ecosystems, user.getUserId(), user.getRole());
        north = TestFixtures.saveWarehouse(warehouses, ecosystems, "North", "N");
        south = TestFixtures.saveWarehouse(warehouses, ecosystems, "South", "S");
        product = products.saveAndFlush(Product.create("Coffee", "00011", "Food", BigDecimal.ONE, north, 0, new String[0]));
        assignWarehouse(north.getId(), manager.getUserId(), cashier.getUserId());
        assignWarehouse(south.getId(), manager.getUserId(), worker.getUserId());
    }

    private UUID receive(Warehouse site, int qty) {
        return movements.create(new StockMovementCreate(StockMovementType.IN, product.getId(), qty,
                null, site.getId(), "Supplier", null, null), admin).id();
    }

    @Test
    void cachedRecordsAndTotalsFollowCurrentAssignments() {
        var hidden = receive(north, 7);
        receive(south, 3);
        var adminMovement = movements.get(hidden, admin);
        when(cache.cacheGet(RedisCacheKeys.movement(admin.getEcosystemId(), hidden),
                com.prodwatch.api.dto.movement.StockMovementResponse.class)).thenReturn(Optional.of(adminMovement));
        when(cache.cacheGet(RedisCacheKeys.warehouse(admin.getEcosystemId(), north.getId()), WarehouseResponse.class))
                .thenReturn(Optional.of(new WarehouseResponse(north.getId(), "Warm north", "N")));
        assertThat(warehouseService.get(north.getId(), admin).name()).isEqualTo("Warm north");
        assertThat(movements.get(hidden, manager).id()).isEqualTo(hidden);
        assertThatThrownBy(() -> movements.get(hidden, worker)).isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(() -> warehouseService.get(north.getId(), worker)).isInstanceOf(ResourceNotFoundException.class);
        var workerCatalog = catalog.get(product.getId(), worker);
        assertThat(workerCatalog.warehouseId()).isNull();
        assertThat(workerCatalog.stock()).isEqualByComparingTo("3");
        assertThat(workerCatalog.stockByWarehouse()).containsOnlyKeys(south.getId());
        assertThat(catalog.get(product.getId(), manager).stock()).isEqualByComparingTo("10");

        counts.start(new Start(product.getId(), north.getId()), admin);
        var visible = counts.start(new Start(product.getId(), south.getId()), worker);
        assertThat(counts.list(0, 1, worker).total()).isEqualTo(1);
        assertThat(counts.list(0, 1, manager).total()).isEqualTo(2);
        assertThat(audit.list("STOCK_RECEIVED", "movement", null, null, null, null, null, worker)).hasSize(1);
        assertThat(audit.list("STOCK_RECEIVED", "movement", null, null, null, null, null, manager)).hasSize(2);
        assignments.replace(worker.getUserId(), new WarehouseAssignments.Update(Set.of(south.getId()), Set.of()), admin);
        assertThat(warehouseService.list(worker)).isEmpty();
        assertThat(catalog.get(product.getId(), worker).stock()).isZero();
        assertThat(audit.list(null, null, null, null, null, null, null, worker)).isEmpty();
        assertThat(counts.list(0, 1, worker).total()).isZero();
        assertThatThrownBy(() -> counts.get(visible.count().id(), worker)).isInstanceOf(ResourceNotFoundException.class);
    }

    @Test
    void cashierCanSellOnlyAtAssignedSitesAndMixedReceiptsRequireEverySite() {
        receive(north, 5);
        receive(south, 4);
        var northLine = new CartItemDto(product.getId(), product.getName(), product.getSku(), 1, BigDecimal.ONE, north.getId());
        var southLine = new CartItemDto(product.getId(), product.getName(), product.getSku(), 1, BigDecimal.ONE, south.getId());
        var single = new TransactionCreate(List.of(northLine), BigDecimal.ONE, new BigDecimal("0.16"), new BigDecimal("1.16"));
        var mixed = new TransactionCreate(List.of(northLine, southLine), new BigDecimal("2.00"), new BigDecimal("0.32"), new BigDecimal("2.32"));
        var receipt = sales.checkout(single, cashier);
        assertThat(sales.get(receipt.id(), cashier).total()).isEqualByComparingTo("1.16");
        assertThatThrownBy(() -> sales.checkout(mixed, cashier)).isInstanceOf(ResourceNotFoundException.class);
        var dual = sales.checkout(mixed, admin);
        assertThat(sales.get(dual.id(), manager).items()).hasSize(2);
        assertThatThrownBy(() -> sales.get(dual.id(), cashier)).isInstanceOf(ResourceNotFoundException.class);
        assertThat(sales.list(null, null, null, null, cashier)).extracting("id").containsExactly(receipt.id());
        assertThat(audit.list(null, "transaction", null, null, null, null, null, cashier)).hasSize(1);
        assertThat(audit.list(null, "transaction", null, null, null, null, null, manager)).hasSize(2);
    }
}
