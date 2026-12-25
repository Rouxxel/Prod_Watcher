package com.prodwatch.api.service;

import static org.assertj.core.api.Assertions.*;
import java.math.BigDecimal;
import java.util.UUID;
import com.prodwatch.api.dto.counts.PhysicalCount.*;
import com.prodwatch.api.entity.*;
import com.prodwatch.api.error.*;
import com.prodwatch.api.repository.*;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.support.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest
@ActiveProfiles("test")
@Transactional
class StockCountServiceTest extends AbstractIntegrationTest {
    @Autowired StockCountService counts;
    @Autowired ProductRepository products;
    @Autowired WarehouseRepository warehouses;
    @Autowired ProfileRepository profiles;
    @Autowired UserRoleRepository roles;
    @Autowired EcosystemRepository ecosystems;
    @Autowired StockMovementRepository movements;

    private final CurrentUser worker = TestFixtures.currentUser(TestFixtures.WORKER_ID, AppRole.warehouse_worker);
    private Warehouse shop;
    private Product product;
    private Profile profile;

    @BeforeEach
    void seed() {
        TestFixtures.seedUser(profiles, roles, ecosystems, TestFixtures.WORKER_ID, AppRole.warehouse_worker);
        profile = profiles.findById(TestFixtures.WORKER_ID).orElseThrow();
        shop = TestFixtures.saveWarehouse(warehouses, ecosystems, "Store", "Caracas");
        assignWarehouse(shop.getId(), TestFixtures.WORKER_ID);
        product = products.saveAndFlush(Product.create("Plantains", "001", "Food", BigDecimal.ONE, shop, 0, new String[0]));
    }

    private void receive(int qty) {
        movements.saveAndFlush(StockMovement.create(StockMovementType.IN, product, BigDecimal.valueOf(qty),
                null, shop, profile, "Supplier", null, null));
    }

    @Test
    void reconcilesPriorReceiptsRecordsVarianceAndReplaysFinalization() {
        receive(40);
        var start = counts.start(new Start(product.getId(), shop.getId()), worker);
        var id = start.count().id();
        assertThat(start.review().quantity()).isEqualByComparingTo("40");
        receive(8);
        var old = new Finish(start.review().cutoff(), new BigDecimal("47"), "Spoiled");
        assertThatThrownBy(() -> counts.finish(id, old, worker)).isInstanceOf(StockCountConflictException.class);
        var current = counts.get(id, worker);
        assertThat(current.review().quantity()).isEqualByComparingTo("48");
        assertThat(counts.movements(id, 0, 10, worker).content().get(0).change()).isEqualByComparingTo("8");
        var body = new Finish(current.review().cutoff(), new BigDecimal("47"), "Spoiled");
        var record = counts.finish(id, body, worker).count();
        assertThat(record.baselineQuantity()).isEqualByComparingTo("40");
        assertThat(record.expectedQuantity()).isEqualByComparingTo("48");
        assertThat(record.finishedBy()).isEqualTo(worker.getUserId());
        assertThat(record.finishedAt()).isNotNull();
        assertThat(record.reason()).isEqualTo("Spoiled");
        assertThat(record.adjustmentId()).isNotNull();
        long size = movements.count();
        assertThat(counts.finish(id, body, worker).count().adjustmentId()).isEqualTo(record.adjustmentId());
        assertThat(movements.count()).isEqualTo(size);
        assertThat(counts.movements(id, 0, 10, worker).total()).isEqualTo(1);
        assertThatThrownBy(() -> counts.finish(id, new Finish(body.reviewedCutoff(), BigDecimal.ZERO, "Other"), worker))
                .isInstanceOf(StockCountConflictException.class);
    }

    @Test
    void handlesZeroCountsPrecisionAndForeignAccess() {
        var start = counts.start(new Start(product.getId(), shop.getId()), worker);
        var id = start.count().id();
        assertThatThrownBy(() -> counts.finish(id, new Finish(start.review().cutoff(), new BigDecimal("0.1"), "Recount"), worker))
                .isInstanceOf(BusinessRuleException.class);
        var result = counts.finish(id, new Finish(start.review().cutoff(), BigDecimal.ZERO, "Empty shelf"), worker);
        assertThat(result.count().adjustmentId()).isNull();
        var other = TestFixtures.currentUser(UUID.randomUUID(), TestFixtures.otherEcosystem(ecosystems).getId(), AppRole.admin);
        assertThatThrownBy(() -> counts.get(id, other)).isInstanceOf(ResourceNotFoundException.class);
        assertThat(counts.list(0, 25, other).content()).isEmpty();
        var inspector = TestFixtures.currentUser(TestFixtures.WORKER_ID, AppRole.inspector);
        assertThat(counts.list(0, 25, inspector).content()).hasSize(1);
        assertThatThrownBy(() -> counts.start(new Start(product.getId(), shop.getId()), inspector))
                .isInstanceOf(ForbiddenException.class);
    }
}
