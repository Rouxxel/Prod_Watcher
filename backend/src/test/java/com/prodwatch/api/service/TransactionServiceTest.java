package com.prodwatch.api.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.util.List;

import com.prodwatch.api.dto.movement.StockMovementCreate;
import com.prodwatch.api.dto.transaction.CartItemDto;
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
    void checkoutDeductsStockAtomically() {
        TransactionCreate request = checkoutRequest(2, new BigDecimal("20.00"), new BigDecimal("3.20"), new BigDecimal("23.20"));

        transactionService.checkout(request, TestFixtures.currentUser(TestFixtures.CASHIER_ID, AppRole.cashier));

        assertThat(inventoryBalanceService.getStockForCheckout(product.getId(), warehouse.getId())).isEqualByComparingTo("8");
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
