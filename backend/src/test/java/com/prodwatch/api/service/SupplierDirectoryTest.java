package com.prodwatch.api.service;

import static org.springframework.http.MediaType.APPLICATION_JSON;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.prodwatch.api.entity.AppRole;
import com.prodwatch.api.repository.EcosystemRepository;
import com.prodwatch.api.repository.ProfileRepository;
import com.prodwatch.api.repository.UserRoleRepository;
import com.prodwatch.api.support.AbstractIntegrationTest;
import com.prodwatch.api.support.TestFixtures;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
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
class SupplierDirectoryTest extends AbstractIntegrationTest {

    private static final String PATH = "/api/v1/suppliers";
    private static final String ADMIN = TestFixtures.bearerHeader(TestFixtures.ADMIN_ID);
    private static final String OTHER = TestFixtures.bearerHeader(TestFixtures.OTHER_ADMIN_ID);
    private static final String WORKER = TestFixtures.bearerHeader(TestFixtures.WORKER_ID);

    @Autowired private MockMvc mvc;
    @Autowired private ObjectMapper json;
    @Autowired private EcosystemRepository ecosystems;
    @Autowired private ProfileRepository profiles;
    @Autowired private UserRoleRepository roles;

    @BeforeEach
    void seedUsers() {
        TestFixtures.seedUser(profiles, roles, ecosystems, TestFixtures.ADMIN_ID, AppRole.admin);
        TestFixtures.seedUser(profiles, roles, ecosystems, TestFixtures.WORKER_ID, AppRole.warehouse_worker);
        TestFixtures.seedUserInEcosystem(profiles, roles, TestFixtures.otherEcosystem(ecosystems),
                TestFixtures.OTHER_ADMIN_ID, AppRole.admin);
    }

    @Test
    void managesSuppliersAndKeepsArchivedDetailsReadable() throws Exception {
        var created = mvc.perform(post(PATH).header("Authorization", ADMIN).contentType(APPLICATION_JSON).content("""
                {"name":"  Local % Components  ", "contactName":"  Ana Martin ",
                 "contactEmail":"  ana@example.invalid ", "contactPhone":"+58 555 0100", "paymentTerms":"Net 30"}
                """))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.name").value("Local % Components"))
                .andExpect(jsonPath("$.contactName").value("Ana Martin"))
                .andExpect(jsonPath("$.contactEmail").value("ana@example.invalid"))
                .andExpect(jsonPath("$.contactPhone").value("+58 555 0100"))
                .andExpect(jsonPath("$.paymentTerms").value("Net 30"))
                .andReturn().getResponse().getContentAsString();
        String id = json.readTree(created).path("id").asText();
        mvc.perform(get(PATH).header("Authorization", ADMIN).param("search", "  % COMPONENTS  "))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].id").value(id));
        mvc.perform(get(PATH).header("Authorization", ADMIN).param("search", "_"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
        mvc.perform(post(PATH).header("Authorization", ADMIN).contentType(APPLICATION_JSON)
                        .content("{\"name\":\"local % components\"}"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("SUPPLIER_NAME_ALREADY_EXISTS"));

        mvc.perform(patch(PATH + "/" + id).header("Authorization", ADMIN).contentType(APPLICATION_JSON)
                        .content("{\"name\":\"Local Parts\",\"paymentTerms\":\"Due on receipt\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.id").value(id))
                .andExpect(jsonPath("$.name").value("Local Parts"))
                .andExpect(jsonPath("$.contactName").doesNotExist())
                .andExpect(jsonPath("$.paymentTerms").value("Due on receipt"));

        var archived = mvc.perform(post(PATH + "/" + id + "/archive").header("Authorization", ADMIN))
                .andExpect(status().isOk()).andExpect(jsonPath("$.archivedAt").isNotEmpty())
                .andReturn().getResponse().getContentAsString();
        String archivedAt = json.readTree(archived).path("archivedAt").asText();
        mvc.perform(post(PATH + "/" + id + "/archive").header("Authorization", ADMIN))
                .andExpect(status().isOk()).andExpect(jsonPath("$.archivedAt").value(archivedAt));
        mvc.perform(get(PATH).header("Authorization", ADMIN))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
        mvc.perform(get(PATH).header("Authorization", ADMIN).param("includeArchived", "true"))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].id").value(id));
        mvc.perform(get(PATH + "/" + id).header("Authorization", ADMIN))
                .andExpect(status().isOk()).andExpect(jsonPath("$.paymentTerms").value("Due on receipt"));
        mvc.perform(patch(PATH + "/" + id).header("Authorization", ADMIN).contentType(APPLICATION_JSON)
                        .content("{\"name\":\"Do not replace archival name\"}"))
                .andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.code").value("SUPPLIER_ARCHIVED"));
    }

    @Test
    void isolatesSupplierDirectoryByRoleAndWorkspace() throws Exception {
        String details = "{\"name\":\"Shared label\"}";
        var created = mvc.perform(post(PATH).header("Authorization", ADMIN)
                        .contentType(APPLICATION_JSON).content(details))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        String foreign = PATH + "/" + json.readTree(created).path("id").asText();
        mvc.perform(get(PATH)).andExpect(status().isUnauthorized());
        mvc.perform(get(PATH).header("Authorization", WORKER)).andExpect(status().isForbidden());
        mvc.perform(get(foreign).header("Authorization", WORKER)).andExpect(status().isForbidden());
        mvc.perform(post(PATH).header("Authorization", WORKER).contentType(APPLICATION_JSON).content(details))
                .andExpect(status().isForbidden());
        mvc.perform(patch(foreign).header("Authorization", WORKER).contentType(APPLICATION_JSON).content(details))
                .andExpect(status().isForbidden());
        mvc.perform(post(foreign + "/archive").header("Authorization", WORKER)).andExpect(status().isForbidden());

        mvc.perform(get(PATH).header("Authorization", OTHER).param("search", "shared").param("includeArchived", "true"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
        mvc.perform(get(foreign).header("Authorization", OTHER)).andExpect(status().isNotFound());
        mvc.perform(patch(foreign).header("Authorization", OTHER).contentType(APPLICATION_JSON).content(details))
                .andExpect(status().isNotFound());
        mvc.perform(post(foreign + "/archive").header("Authorization", OTHER)).andExpect(status().isNotFound());
        mvc.perform(post(PATH).header("Authorization", OTHER).contentType(APPLICATION_JSON).content(details))
                .andExpect(status().isCreated());
    }

    @Test
    void validatesSupplierInput() throws Exception {
        mvc.perform(post(PATH).header("Authorization", ADMIN).contentType(APPLICATION_JSON)
                        .content("{\"name\":\" \"}"))
                .andExpect(status().isBadRequest());
        mvc.perform(post(PATH).header("Authorization", ADMIN).contentType(APPLICATION_JSON)
                        .content("{\"name\":\"Supplier\",\"contactEmail\":\"missing-domain\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_EMAIL"));
        mvc.perform(post(PATH).header("Authorization", ADMIN).contentType(APPLICATION_JSON)
                        .content("{\"name\":\"Supplier\",\"paymentTerms\":\"bad\\u0000text\"}"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));
    }
}
