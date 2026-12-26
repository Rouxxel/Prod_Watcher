package com.prodwatch.api.controller;

import static com.prodwatch.api.support.TestFixtures.ADMIN_ID;
import static com.prodwatch.api.support.TestFixtures.DEMO_ECOSYSTEM_ID;
import static com.prodwatch.api.support.TestFixtures.OTHER_ADMIN_ID;
import static com.prodwatch.api.support.TestFixtures.WORKER_ID;
import static org.hamcrest.Matchers.contains;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.OffsetDateTime;
import java.util.UUID;

import com.prodwatch.api.entity.AppRole;
import com.prodwatch.api.repository.EcosystemRepository;
import com.prodwatch.api.repository.ProfileRepository;
import com.prodwatch.api.repository.UserRoleRepository;
import com.prodwatch.api.repository.WarehouseRepository;
import com.prodwatch.api.repository.WorkspaceSettingsRepository;
import com.prodwatch.api.support.AbstractIntegrationTest;
import com.prodwatch.api.support.TestFixtures;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Transactional
class AuditFilterIntegrationTest extends AbstractIntegrationTest {

    @Autowired private MockMvc mvc;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private EcosystemRepository ecosystems;
    @Autowired private ProfileRepository profiles;
    @Autowired private UserRoleRepository roles;
    @Autowired private WarehouseRepository warehouses;
    @Autowired private WorkspaceSettingsRepository settings;

    @Test
    void filtersIntersectWithinTheSpringClockChangeAndRespectAuditScope() throws Exception {
        TestFixtures.seedUser(profiles, roles, ecosystems, ADMIN_ID, AppRole.admin);
        TestFixtures.seedUser(profiles, roles, ecosystems, WORKER_ID, AppRole.warehouse_worker);
        var otherEcosystem = TestFixtures.otherEcosystem(ecosystems);
        TestFixtures.seedUserInEcosystem(profiles, roles, otherEcosystem, OTHER_ADMIN_ID, AppRole.admin);
        var workspaceSettings = settings.findByEcosystem_Id(DEMO_ECOSYSTEM_ID).orElseThrow();
        workspaceSettings.setBusinessTimeZone("Europe/Berlin");
        settings.save(workspaceSettings);
        UUID north = TestFixtures.saveWarehouse(warehouses, ecosystems, "North", "Berlin").getId();
        UUID south = TestFixtures.saveWarehouse(warehouses, ecosystems, "South", "Berlin").getId();
        assignWarehouse(north, WORKER_ID);
        profiles.flush();

        String prior = addAudit(ADMIN_ID, DEMO_ECOSYSTEM_ID, "PRODUCT_UPDATED", "product",
                "2026-03-28T22:59:59.999999Z", north);
        String start = addAudit(ADMIN_ID, DEMO_ECOSYSTEM_ID, "PRODUCT_UPDATED", "product",
                "2026-03-28T23:00:00Z", north);
        String otherEmployee = addAudit(WORKER_ID, DEMO_ECOSYSTEM_ID, "PRODUCT_UPDATED", "product",
                "2026-03-29T12:00:00Z", north);
        String otherAction = addAudit(ADMIN_ID, DEMO_ECOSYSTEM_ID, "PRODUCT_CREATED", "product",
                "2026-03-29T13:00:00Z", north);
        String otherEntity = addAudit(ADMIN_ID, DEMO_ECOSYSTEM_ID, "WAREHOUSE_UPDATED", "warehouse",
                "2026-03-29T14:00:00Z", north);
        String end = addAudit(ADMIN_ID, DEMO_ECOSYSTEM_ID, "PRODUCT_UPDATED", "product",
                "2026-03-29T21:59:59.999999Z", north);
        String next = addAudit(ADMIN_ID, DEMO_ECOSYSTEM_ID, "PRODUCT_UPDATED", "product",
                "2026-03-29T22:00:00Z", north);
        String restricted = addAudit(ADMIN_ID, DEMO_ECOSYSTEM_ID, "PRODUCT_UPDATED", "product",
                "2026-03-29T15:00:00Z", north, south);
        String otherWorkspace = addAudit(OTHER_ADMIN_ID, otherEcosystem.getId(), "PRODUCT_UPDATED", "product",
                "2026-03-29T16:00:00Z");

        mvc.perform(listAs(WORKER_ID))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[*].id").value(contains(
                        next, end, otherEntity, otherAction, otherEmployee, start, prior)));
        mvc.perform(listAs(WORKER_ID).param("action", "PRODUCT_UPDATED"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[*].id").value(contains(next, end, otherEmployee, start, prior)));
        mvc.perform(listAs(WORKER_ID).param("entity", "warehouse"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[*].id").value(contains(otherEntity)));
        mvc.perform(listAs(WORKER_ID).param("userId", WORKER_ID.toString()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[*].id").value(contains(otherEmployee)));

        mvc.perform(berlinSundayAs(WORKER_ID))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[*].id").value(contains(end, start)));
        mvc.perform(berlinSundayAs(ADMIN_ID))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[*].id").value(contains(end, restricted, start)));
        mvc.perform(berlinSundayAs(WORKER_ID).param("from", "2026-03-29T22:00:00Z"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$").isEmpty());
        mvc.perform(listAs(WORKER_ID).param("from", "2026-03-29T22:00:00Z")
                        .param("to", "2026-03-29T22:00:00Z"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[*].id").value(contains(next)));

        mvc.perform(get("/api/v1/audit/{id}", end).header("Authorization", TestFixtures.bearerHeader(WORKER_ID)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(end))
                .andExpect(jsonPath("$.action").value("PRODUCT_UPDATED"))
                .andExpect(jsonPath("$.entity").value("product"))
                .andExpect(jsonPath("$.userId").value(ADMIN_ID.toString()));
        mvc.perform(get("/api/v1/audit/{id}", restricted)
                        .header("Authorization", TestFixtures.bearerHeader(WORKER_ID)))
                .andExpect(status().isNotFound());
        mvc.perform(get("/api/v1/audit/{id}", otherWorkspace)
                        .header("Authorization", TestFixtures.bearerHeader(ADMIN_ID)))
                .andExpect(status().isNotFound());
    }

    private MockHttpServletRequestBuilder listAs(UUID viewer) {
        return get("/api/v1/audit").header("Authorization", TestFixtures.bearerHeader(viewer));
    }

    private MockHttpServletRequestBuilder berlinSundayAs(UUID viewer) {
        return listAs(viewer).param("action", "PRODUCT_UPDATED").param("entity", "product")
                .param("userId", ADMIN_ID.toString()).param("fromDay", "2026-03-29").param("toDay", "2026-03-29");
    }

    private String addAudit(UUID actor, UUID workspace, String action, String entity, String at, UUID... sites) {
        UUID id = UUID.randomUUID();
        jdbc.update("""
                insert into audit_entries (id, user_id, ecosystem_id, action, entity, entity_id, entity_label, created_at)
                values (?, ?, ?, ?, ?, ?, 'Fixture record', ?)
                """, id, actor, workspace, action, entity, UUID.randomUUID(), OffsetDateTime.parse(at));
        for (UUID site : sites) {
            jdbc.update("insert into audit_warehouse_sites (ecosystem_id, audit_id, warehouse_id) values (?, ?, ?)",
                    workspace, id, site);
        }
        return id.toString();
    }
}
