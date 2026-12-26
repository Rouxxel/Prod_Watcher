package com.prodwatch.api.service;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import com.prodwatch.api.dto.movement.StockMovementCreate;
import com.prodwatch.api.dto.warehouse.WarehouseCreate;
import com.prodwatch.api.dto.warehouse.WarehouseResponse;
import com.prodwatch.api.entity.AppRole;
import com.prodwatch.api.entity.Ecosystem;
import com.prodwatch.api.entity.Product;
import com.prodwatch.api.entity.Profile;
import com.prodwatch.api.entity.StockMovementType;
import com.prodwatch.api.entity.UserRole;
import com.prodwatch.api.repository.AuditEntryRepository;
import com.prodwatch.api.repository.EcosystemRepository;
import com.prodwatch.api.repository.InventoryBalanceRepository;
import com.prodwatch.api.repository.ProductRepository;
import com.prodwatch.api.repository.ProfileRepository;
import com.prodwatch.api.repository.UserRoleRepository;
import com.prodwatch.api.repository.WarehouseRepository;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.support.AbstractIntegrationTest;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest
@ActiveProfiles("test")
@Transactional
class AuthBootstrapServiceTest extends AbstractIntegrationTest {

    @Autowired
    private AuthBootstrapService authBootstrapService;

    @Autowired
    private UserRoleRepository userRoleRepository;

    @Autowired
    private ProfileRepository profileRepository;

    @Autowired
    private EcosystemRepository ecosystemRepository;

    @Autowired
    private WarehouseRepository warehouseRepository;

    @Autowired
    private WarehouseService warehouseService;

    @Autowired
    private AuditEntryRepository auditEntryRepository;

    @Autowired
    private ProductRepository productRepository;

    @Autowired
    private StockMovementService stockMovementService;

    @Autowired
    private InventoryBalanceRepository inventoryBalanceRepository;

    @Test
    void signupIsAlwaysAllowed() {
        Profile adminProfile = profileRepository.save(Profile.create(
                UUID.randomUUID(), "admin@test.local", "Admin", true));
        userRoleRepository.save(new UserRole(adminProfile, AppRole.admin));

        assertThat(authBootstrapService.isSignupAllowed()).isTrue();
    }

    @Test
    void confirmedSignupBecomesAdmin() {
        UUID userId = UUID.randomUUID();
        profileRepository.save(Profile.create(userId, "owner@test.local", "Owner", true));

        authBootstrapService.assignAdminFromSignup(userId);

        assertThat(userRoleRepository.findByUser_Id(userId)).get().extracting(UserRole::getRole).isEqualTo(AppRole.admin);
        Profile profile = profileRepository.findById(userId).orElseThrow();
        assertThat(profile.getEcosystem()).isNotNull();
        assertThat(profile.getEcosystem().getName()).isEqualTo("Owner's workspace");
        assertThat(warehouseRepository.findAllByEcosystem_Id(profile.getEcosystemId())).isEmpty();
    }

    @Test
    void confirmedSignupBecomesAdminEvenWhenOtherAdminsExist() {
        Profile existingAdmin = profileRepository.save(Profile.create(
                UUID.randomUUID(), "admin@test.local", "Admin", true));
        userRoleRepository.save(new UserRole(existingAdmin, AppRole.admin));

        UUID userId = UUID.randomUUID();
        profileRepository.save(Profile.create(userId, "owner2@test.local", "Owner Two", true));

        authBootstrapService.assignAdminFromSignup(userId);

        assertThat(userRoleRepository.findByUser_Id(userId)).get().extracting(UserRole::getRole).isEqualTo(AppRole.admin);
    }

    @Test
    void ensureAdminRoleFromSignupIsIdempotent() {
        UUID userId = UUID.randomUUID();
        profileRepository.save(Profile.create(userId, "owner@test.local", "Owner", true));

        authBootstrapService.ensureAdminRoleFromSignup(userId, null);
        Ecosystem firstEcosystem =
                profileRepository.findById(userId).orElseThrow().getEcosystem();
        authBootstrapService.ensureAdminRoleFromSignup(userId, null);

        assertThat(userRoleRepository.findByUser_Id(userId)).get().extracting(UserRole::getRole).isEqualTo(AppRole.admin);
        assertThat(profileRepository.findById(userId).orElseThrow().getEcosystem().getId())
                .isEqualTo(firstEcosystem.getId());
    }

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void concurrentFirstLocationRequestsCreateAndAuditOneWarehouse() throws Exception {
        CurrentUser owner = createOwner();
        CyclicBarrier start = new CyclicBarrier(2);
        ExecutorService workers = Executors.newFixedThreadPool(2);
        try {
            Future<WarehouseResponse> first = workers.submit(() -> {
                start.await(10, TimeUnit.SECONDS);
                return warehouseService.initializeFirst(new WarehouseCreate("Main shop", "Front"), owner);
            });
            Future<WarehouseResponse> retry = workers.submit(() -> {
                start.await(10, TimeUnit.SECONDS);
                return warehouseService.initializeFirst(new WarehouseCreate("Shop", "Front"), owner);
            });

            WarehouseResponse location = first.get(20, TimeUnit.SECONDS);
            assertThat(retry.get(20, TimeUnit.SECONDS)).isEqualTo(location);
            assertThat(warehouseService.listFresh(owner)).containsExactly(location);
            assertThat(auditEntryRepository.findByEntityIdOrderByCreatedAtDesc(location.id()))
                    .hasSize(1);
        } finally {
            workers.shutdownNow();
            if (workers.awaitTermination(20, TimeUnit.SECONDS)) {
                auditEntryRepository.deleteAll(auditEntryRepository.findByUser_IdOrderByCreatedAtDesc(owner.getUserId()));
                warehouseRepository.deleteAll(warehouseRepository.findAllByEcosystem_Id(owner.getEcosystemId()));
                userRoleRepository.findByUser_Id(owner.getUserId()).ifPresent(userRoleRepository::delete);
                profileRepository.deleteById(owner.getUserId());
                ecosystemRepository.deleteById(owner.getEcosystemId());
            }
        }
    }

    @Test
    void addingLocationPreservesExistingWarehouseAndStock() {
        CurrentUser owner = createOwner();
        WarehouseResponse first = warehouseService.create(new WarehouseCreate("Main shop", "Front"), owner);
        Product product = productRepository.save(Product.create(
                "Coffee", "SETUP-COFFEE", "General", BigDecimal.TEN,
                warehouseRepository.findById(first.id()).orElseThrow(), 0, null));
        stockMovementService.create(
                new StockMovementCreate(
                        StockMovementType.IN, product.getId(), 7, null, first.id(), "Supplier", null, null),
                owner);

        WarehouseResponse second = warehouseService.create(new WarehouseCreate("Annex", "Rear"), owner);
        WarehouseResponse repeatedSetup = warehouseService.initializeFirst(
                new WarehouseCreate("Different name", "Different address"), owner);

        assertThat(repeatedSetup).isEqualTo(first);
        assertThat(warehouseService.listFresh(owner)).containsExactlyInAnyOrder(first, second);
        assertThat(productRepository.findById(product.getId()).orElseThrow().getDefaultWarehouse().getId())
                .isEqualTo(first.id());
        assertThat(inventoryBalanceRepository.getStockForProduct(product.getId(), first.id())).isEqualByComparingTo("7");
        assertThat(inventoryBalanceRepository.getStockForProduct(product.getId(), second.id())).isZero();
    }

    private CurrentUser createOwner() {
        UUID userId = UUID.randomUUID();
        String email = userId + "@example.test";
        profileRepository.save(Profile.create(userId, email, "Owner", true));
        authBootstrapService.assignAdminFromSignup(userId);
        UUID ecosystemId = profileRepository.findById(userId).orElseThrow().getEcosystemId();
        return new CurrentUser(userId, ecosystemId, email, AppRole.admin, true);
    }

    @Test
    void createEcosystemIfAbsentIsIdempotent() {
        UUID userId = UUID.randomUUID();
        profileRepository.save(Profile.create(userId, "owner@test.local", "Owner", true));

        Ecosystem first = authBootstrapService.createEcosystemIfAbsent(userId);
        Ecosystem second = authBootstrapService.createEcosystemIfAbsent(userId);

        assertThat(second.getId()).isEqualTo(first.getId());
        assertThat(first.getName()).isEqualTo("Owner's workspace");
    }
}
