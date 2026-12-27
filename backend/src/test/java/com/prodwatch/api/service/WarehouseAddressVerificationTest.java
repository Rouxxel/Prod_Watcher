package com.prodwatch.api.service;

import static com.prodwatch.api.service.WarehouseAddressVerifier.Precision.AREA;
import static com.prodwatch.api.service.WarehouseAddressVerifier.Precision.STREET;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.http.MediaType.APPLICATION_JSON;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.io.IOException;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.prodwatch.api.dto.warehouse.WarehouseAddress;
import com.prodwatch.api.entity.AppRole;
import com.prodwatch.api.repository.AuditEntryRepository;
import com.prodwatch.api.repository.EcosystemRepository;
import com.prodwatch.api.repository.ProfileRepository;
import com.prodwatch.api.repository.UserRoleRepository;
import com.prodwatch.api.repository.WarehouseRepository;
import com.prodwatch.api.service.WarehouseAddressVerifier.Candidate;
import com.prodwatch.api.service.WarehouseAddressVerifier.Lookup;
import com.prodwatch.api.support.AbstractIntegrationTest;
import com.prodwatch.api.support.TestFixtures;
import jakarta.persistence.EntityManager;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Transactional
class WarehouseAddressVerificationTest extends AbstractIntegrationTest {
    private static final String WAREHOUSES = "/api/v1/warehouses";
    private static final String ADMIN = TestFixtures.bearerHeader(TestFixtures.ADMIN_ID);
    private static final String REVIEW_CLIENT = "192.0.2.24";
    private static final String STREET_ADDRESS = "Sample Street 17";
    private static final WarehouseAddress BERLIN = new WarehouseAddress("DE", "DE-BE", STREET_ADDRESS);

    @Autowired private MockMvc api;
    @Autowired private ObjectMapper json;
    @Autowired private ProfileRepository profiles;
    @Autowired private UserRoleRepository roles;
    @Autowired private EcosystemRepository ecosystems;
    @Autowired private WarehouseRepository warehouses;
    @Autowired private AuditEntryRepository auditEntries;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private EntityManager entities;
    @MockBean private Lookup lookup;

    @BeforeEach
    void seed() {
        TestFixtures.seedUser(profiles, roles, ecosystems, TestFixtures.ADMIN_ID, AppRole.admin);
        TestFixtures.seedUser(profiles, roles, ecosystems, TestFixtures.WORKER_ID, AppRole.warehouse_worker);
        TestFixtures.seedUser(profiles, roles, ecosystems, TestFixtures.MANAGER_ID, AppRole.warehouse_manager);
    }

    @ParameterizedTest
    @CsvSource({"DE,DE-BE,Sample Street 17", "VE,VE-A,Calle de Ejemplo 17"})
    void exactStreetMatchCanBePreviewedAndIsPersistedOnSave(String country, String region, String street)
            throws Exception {
        var address = new WarehouseAddress(country, region, street);
        when(lookup.find(address)).thenReturn(List.of(new Candidate(street.toUpperCase(Locale.ROOT),
                country, region, STREET)));
        api.perform(post(WAREHOUSES + "/address-check").header("Authorization", ADMIN)
                        .contentType(APPLICATION_JSON).content(json.writeValueAsString(address)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.outcome").value("MATCHED"));
        assertThat(warehouses.count()).isZero();

        String id = saveFirst(address, "VERIFIED", false);
        entities.flush();
        entities.clear();
        api.perform(get(WAREHOUSES + "/{id}", id).header("Authorization", ADMIN))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.address.streetAddress").value(street))
                .andExpect(jsonPath("$.addressStatus").value("VERIFIED"));
    }

    @ParameterizedTest
    @CsvSource({"DE,DE-BY,REGION_MISMATCH", "VE,VE-A,COUNTRY_MISMATCH"})
    void mismatchedLocationBlocksSaveEvenWhenReviewIsRequested(String country, String region, String outcome)
            throws Exception {
        when(lookup.find(BERLIN)).thenReturn(List.of(new Candidate(STREET_ADDRESS, country, region, STREET)));
        api.perform(post(WAREHOUSES + "/address-check").header("Authorization", ADMIN)
                        .contentType(APPLICATION_JSON).content(json.writeValueAsString(BERLIN)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.outcome").value(outcome));
        api.perform(post(WAREHOUSES).header("Authorization", ADMIN).contentType(APPLICATION_JSON)
                        .content(payload(BERLIN, true)))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("WAREHOUSE_ADDRESS_" + outcome));
        assertThat(warehouses.count()).isZero();
    }

    @Test
    void areaOnlyAmbiguousMissingAndFuzzyResultsRemainUnverified() throws Exception {
        var area = new Candidate(STREET_ADDRESS, "DE", "DE-BE", AREA);
        var exact = new Candidate(STREET_ADDRESS, "DE", "DE-BE", STREET);
        var alternative = new Candidate(STREET_ADDRESS, "DE", "DE-BY", STREET);
        var unknownRegion = new Candidate(STREET_ADDRESS, "DE", "DE-XX", STREET);
        var differentStreet = new Candidate("Sample Street 71", "DE", "DE-BE", STREET);
        when(lookup.find(BERLIN)).thenReturn(List.of(area))
                .thenReturn(List.of(exact, alternative))
                .thenReturn(List.of())
                .thenReturn(List.of(unknownRegion))
                .thenReturn(List.of(differentStreet));

        for (int attempt = 0; attempt < 5; attempt++) {
            api.perform(post(WAREHOUSES + "/address-check").header("Authorization", ADMIN)
                            .contentType(APPLICATION_JSON).content(json.writeValueAsString(BERLIN)))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.outcome").value("UNVERIFIED"));
        }
    }

    @Test
    void outageAllowsReviewAndClientCannotClaimVerification() throws Exception {
        when(lookup.find(BERLIN)).thenThrow(new IOException("Synthetic outage"));
        api.perform(post(WAREHOUSES).header("Authorization", ADMIN).contentType(APPLICATION_JSON)
                        .content(payload(BERLIN, false)))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.addressStatus").value("UNVERIFIED"));

        api.perform(post(WAREHOUSES).header("Authorization", ADMIN).contentType(APPLICATION_JSON)
                        .content(payload(BERLIN, true)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.addressStatus").value("REVIEW_REQUESTED"));
    }

    @Test
    void nameOnlyChangesPreserveStatusAndChangedStreetOrRegionRequiresFreshEvidence() throws Exception {
        when(lookup.find(BERLIN)).thenReturn(List.of(new Candidate(STREET_ADDRESS, "DE", "DE-BE", STREET)));
        String id = saveFirst(BERLIN, "VERIFIED", false);
        api.perform(patch(WAREHOUSES + "/{id}", id).header("Authorization", ADMIN)
                        .contentType(APPLICATION_JSON).content("{\"name\":\"Renamed\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.addressStatus").value("VERIFIED"));

        var changedStreet = new WarehouseAddress("DE", "DE-BE", "Sample Street 19");
        api.perform(patch(WAREHOUSES + "/{id}", id).header("Authorization", ADMIN)
                        .contentType(APPLICATION_JSON).content(payload(changedStreet, true)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.addressStatus").value("REVIEW_REQUESTED"));
        var changedRegion = new WarehouseAddress("DE", "DE-BY", changedStreet.streetAddress());
        api.perform(patch(WAREHOUSES + "/{id}", id).header("Authorization", ADMIN)
                        .contentType(APPLICATION_JSON).content(payload(changedRegion, false)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.addressStatus").value("UNVERIFIED"));
    }

    @Test
    void previewRequiresAnAdminOrAnAssignedManager() throws Exception {
        var site = TestFixtures.saveWarehouse(warehouses, ecosystems, "Restricted", "Legacy fixture");
        api.perform(post(WAREHOUSES + "/address-check")
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.WORKER_ID))
                        .contentType(APPLICATION_JSON).content(json.writeValueAsString(BERLIN)))
                .andExpect(status().isForbidden());
        api.perform(post(WAREHOUSES + "/address-check")
                        .param("warehouseId", site.getId().toString())
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.MANAGER_ID))
                        .contentType(APPLICATION_JSON).content(json.writeValueAsString(BERLIN)))
                .andExpect(status().isNotFound());
        verifyNoInteractions(lookup);
        assignWarehouse(site.getId(), TestFixtures.MANAGER_ID);
        api.perform(post(WAREHOUSES + "/address-check")
                        .param("warehouseId", site.getId().toString())
                        .header("Authorization", TestFixtures.bearerHeader(TestFixtures.MANAGER_ID))
                        .contentType(APPLICATION_JSON).content(json.writeValueAsString(BERLIN)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.outcome").value("UNVERIFIED"));
    }

    @Test
    void approvalRequiresAnAdminAndRecordsOneSiteScopedAuditEntry() throws Exception {
        String id = saveFirst(BERLIN, "REVIEW_REQUESTED", true);
        UUID warehouseId = UUID.fromString(id);
        assignWarehouse(warehouseId, TestFixtures.MANAGER_ID);
        assignWarehouse(warehouseId, TestFixtures.WORKER_ID);
        clearInvocations(lookup);

        approve(id, BERLIN, TestFixtures.bearerHeader(TestFixtures.MANAGER_ID))
                .andExpect(status().isForbidden());
        approve(id, BERLIN, TestFixtures.bearerHeader(TestFixtures.WORKER_ID))
                .andExpect(status().isForbidden());
        approve(id, BERLIN, ADMIN).andExpect(status().isOk())
                .andExpect(jsonPath("$.addressStatus").value("REVIEW_APPROVED"));
        approve(id, BERLIN, ADMIN).andExpect(status().isOk())
                .andExpect(jsonPath("$.addressStatus").value("REVIEW_APPROVED"));
        verifyNoInteractions(lookup);

        entities.flush();
        entities.clear();
        api.perform(get(WAREHOUSES + "/{id}", id).header("Authorization", ADMIN)
                        .header("X-Forwarded-For", REVIEW_CLIENT))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.addressStatus").value("REVIEW_APPROVED"));
        assertThat(auditEntries.findAll())
                .filteredOn(entry -> entry.getAction().equals("WAREHOUSE_ADDRESS_REVIEW_APPROVED"))
                .singleElement().satisfies(entry -> {
                    assertThat(entry.getUser().getId()).isEqualTo(TestFixtures.ADMIN_ID);
                    assertThat(entry.getEntity()).isEqualTo("warehouse");
                    assertThat(entry.getEntityId()).isEqualTo(warehouseId);
                    assertThat(jdbc.queryForList(
                            "select warehouse_id from audit_warehouse_sites where audit_id = ? and ecosystem_id = ?",
                            UUID.class, entry.getId(), entry.getEcosystem().getId()))
                            .containsExactly(warehouseId);
                });
    }

    @Test
    void staleAddressCannotBeApprovedAndOnlyReviewRequestedAddressesAreEligible() throws Exception {
        String id = saveFirst(BERLIN, "REVIEW_REQUESTED", true);
        var changed = new WarehouseAddress("DE", "DE-BE", "Sample Street 19");
        api.perform(patch(WAREHOUSES + "/{id}", id).header("Authorization", ADMIN)
                        .header("X-Forwarded-For", REVIEW_CLIENT)
                        .contentType(APPLICATION_JSON).content(payload(changed, true)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.addressStatus").value("REVIEW_REQUESTED"));

        approve(id, BERLIN, ADMIN).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("WAREHOUSE_ADDRESS_REVIEW_CONFLICT"));
        approve(id, changed, ADMIN).andExpect(status().isOk())
                .andExpect(jsonPath("$.addressStatus").value("REVIEW_APPROVED"));
        api.perform(patch(WAREHOUSES + "/{id}", id).header("Authorization", ADMIN)
                        .header("X-Forwarded-For", REVIEW_CLIENT)
                        .contentType(APPLICATION_JSON).content("{\"name\":\"Renamed\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.addressStatus").value("REVIEW_APPROVED"));
        api.perform(patch(WAREHOUSES + "/{id}", id).header("Authorization", ADMIN)
                        .header("X-Forwarded-For", REVIEW_CLIENT)
                        .contentType(APPLICATION_JSON).content(payload(changed, false)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.addressStatus").value("REVIEW_APPROVED"));

        var forged = (ObjectNode) json.readTree(payload(BERLIN, false));
        forged.put("addressStatus", "REVIEW_APPROVED");
        api.perform(patch(WAREHOUSES + "/{id}", id).header("Authorization", ADMIN)
                        .header("X-Forwarded-For", REVIEW_CLIENT)
                        .contentType(APPLICATION_JSON).content(forged.toString()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.addressStatus").value("UNVERIFIED"));
        approve(id, BERLIN, ADMIN).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("WAREHOUSE_ADDRESS_REVIEW_CONFLICT"));
    }

    private ResultActions approve(String id, WarehouseAddress address,
            String authorization) throws Exception {
        return api.perform(post(WAREHOUSES + "/{id}/address-review/approve", id)
                .header("Authorization", authorization).header("X-Forwarded-For", REVIEW_CLIENT)
                .contentType(APPLICATION_JSON)
                .content(json.writeValueAsString(address)));
    }

    private String saveFirst(WarehouseAddress address, String expectedStatus, boolean review) throws Exception {
        var response = api.perform(post(WAREHOUSES + "/first").header("Authorization", ADMIN)
                        .header("X-Forwarded-For", REVIEW_CLIENT)
                        .contentType(APPLICATION_JSON).content(payload(address, review)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.addressStatus").value(expectedStatus))
                .andReturn().getResponse();
        return json.readTree(response.getContentAsString()).get("id").asText();
    }

    private String payload(WarehouseAddress address, boolean review) {
        var body = json.createObjectNode();
        body.put("name", "Fixture location");
        body.set("address", json.valueToTree(address));
        body.put("reviewAddress", review);
        body.put("addressStatus", "VERIFIED");
        return body.toString();
    }
}
