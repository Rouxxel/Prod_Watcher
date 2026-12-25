package com.prodwatch.api.service;

import java.util.Set;
import java.util.UUID;
import com.prodwatch.api.dto.user.WarehouseAssignments.Update;
import com.prodwatch.api.entity.AppRole;
import com.prodwatch.api.error.BusinessRuleException;
import com.prodwatch.api.error.ForbiddenException;
import com.prodwatch.api.error.ResourceNotFoundException;
import com.prodwatch.api.error.WarehouseAssignmentConflictException;
import com.prodwatch.api.repository.ProfileRepository;
import com.prodwatch.api.repository.WarehouseRepository;
import com.prodwatch.api.repository.UserRoleRepository;
import com.prodwatch.api.repository.EcosystemRepository;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.support.AbstractIntegrationTest;
import com.prodwatch.api.support.TestFixtures;
import jakarta.persistence.EntityManager;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.Transactional;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest
@ActiveProfiles("test")
@Transactional
class WarehouseAssignmentServiceTest extends AbstractIntegrationTest {
    @Autowired WarehouseAssignmentService assignments;
    @Autowired ProfileRepository profiles;
    @Autowired UserRoleRepository roles;
    @Autowired EcosystemRepository ecosystems;
    @Autowired WarehouseRepository warehouses;
    @Autowired EntityManager entities;
    private final UUID manager = TestFixtures.MANAGER_ID;
    private final CurrentUser admin = TestFixtures.currentUser(TestFixtures.ADMIN_ID, AppRole.admin);
    private UUID north;
    private UUID south;

    @BeforeEach
    void seed() {
        TestFixtures.seedUser(profiles, roles, ecosystems, admin.getUserId(), AppRole.admin);
        TestFixtures.seedUser(profiles, roles, ecosystems, manager, AppRole.warehouse_manager);
        north = TestFixtures.saveWarehouse(warehouses, ecosystems, "North", "A").getId();
        south = TestFixtures.saveWarehouse(warehouses, ecosystems, "South", "B").getId();
        entities.flush();
    }

    @Test
    void managerStartsEmptyAndConflictingReplacementsPreserveCurrentSites() {
        assertThat(assignments.get(manager, admin).warehouseIds()).isEmpty();
        var both = new Update(Set.of(), Set.of(north, south));
        assertThat(assignments.replace(manager, both, admin).warehouseIds()).containsExactlyInAnyOrder(north, south);
        assertThat(assignments.replace(manager, both, admin).warehouseIds()).containsExactlyInAnyOrder(north, south);
        assertThatThrownBy(() -> assignments.replace(manager, new Update(Set.of(), Set.of(north)), admin))
                .isInstanceOf(WarehouseAssignmentConflictException.class);
        assertThat(assignments.replace(manager, new Update(Set.of(north, south), Set.of()), admin).warehouseIds()).isEmpty();
    }

    @Test
    void onlyAdminsManageSitesAndAdminAccessCannotBeRemoved() {
        var staff = TestFixtures.currentUser(manager, AppRole.warehouse_manager);
        assertThatThrownBy(() -> assignments.get(manager, staff)).isInstanceOf(ForbiddenException.class);
        assertThatThrownBy(() -> assignments.replace(manager, new Update(Set.of(), Set.of(north)), staff))
                .isInstanceOf(ForbiddenException.class);
        assertThat(assignments.get(admin.getUserId(), admin).workspaceWide()).isTrue();
        assertThatThrownBy(() -> assignments.replace(admin.getUserId(), new Update(Set.of(), Set.of()), admin))
                .isInstanceOf(BusinessRuleException.class);
    }

    @Test
    void otherWorkspaceSitesAndEmployeesCannotBeAssigned() {
        var other = TestFixtures.otherEcosystem(ecosystems);
        UUID foreignSite = TestFixtures.saveWarehouse(warehouses, other, "South", "Elsewhere").getId();
        UUID foreignUser = UUID.randomUUID();
        TestFixtures.seedUserInEcosystem(profiles, roles, other, foreignUser, AppRole.warehouse_worker);
        entities.flush();
        assignments.replace(manager, new Update(Set.of(), Set.of(north)), admin);
        assertThatThrownBy(() -> assignments.replace(manager, new Update(Set.of(north), Set.of(south, foreignSite)), admin))
                .isInstanceOf(ResourceNotFoundException.class);
        assertThat(assignments.get(manager, admin).warehouseIds()).containsExactly(north);
        assertThatThrownBy(() -> assignments.replace(foreignUser, new Update(Set.of(), Set.of(north)), admin))
                .isInstanceOf(ResourceNotFoundException.class);
    }
}
