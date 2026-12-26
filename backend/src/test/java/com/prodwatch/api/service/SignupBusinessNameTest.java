package com.prodwatch.api.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.jsonPath;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.UUID;

import com.prodwatch.api.controller.auth.AuthController;
import com.prodwatch.api.dto.settings.SettingsUpdateRequest;
import com.prodwatch.api.entity.AppRole;
import com.prodwatch.api.entity.Profile;
import com.prodwatch.api.repository.ProfileRepository;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.support.AbstractIntegrationTest;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.client.RestClient;

@SpringBootTest
@ActiveProfiles("test")
@Transactional
class SignupBusinessNameTest extends AbstractIntegrationTest {

    private static final String AUTH_PROVIDER = "http://auth.example.test";
    private static final String OWNER_EMAIL = "owner@example.test";
    private static final String LOGIN = """
            {"email":"owner@example.test","password":"fixture-password"}
            """;

    @Autowired
    private AuthBootstrapService bootstrap;

    @Autowired
    private UserService users;

    @Autowired
    private SettingsService settings;

    @Autowired
    private ProfileRepository profiles;

    private MockRestServiceServer authProvider;
    private MockMvc mvc;

    @BeforeEach
    void stubAuthProvider() {
        RestClient.Builder builder = RestClient.builder();
        authProvider = MockRestServiceServer.bindTo(builder).build();
        SupabaseAuthService supabase = new SupabaseAuthService(
                builder, AUTH_PROVIDER, "fixture-anon", "fixture-service", "http://frontend.example.test");
        mvc = MockMvcBuilders.standaloneSetup(new AuthController(bootstrap, supabase, users, mock(SignupEmailService.class)))
                .addPlaceholderValue("config.endpoints.auth_endpoint.endpoint_prefix", "/api/v1")
                .addPlaceholderValue("config.endpoints.auth_endpoint.endpoint_route", "/auth")
                .build();
    }

    @Test
    void signupRequiresCompanyNameBeforeCallingAuthProvider() throws Exception {
        for (String fields : new String[] {"", ",\"businessName\":\"  \"", ",\"businessName\":\"" + "a".repeat(256) + "\""}) {
            mvc.perform(post("/api/v1/auth/signup").contentType(MediaType.APPLICATION_JSON).content("""
                    {"email":"owner@example.test","password":"fixture-password","name":"Ana Owner"%s}
                    """.formatted(fields)))
                    .andExpect(status().isBadRequest());
        }
        authProvider.verify();
    }

    @Test
    void confirmationAndLoginReuseWorkspaceWithoutOverwritingEditedName() throws Exception {
        UUID ownerId = UUID.randomUUID();
        profiles.save(Profile.create(ownerId, OWNER_EMAIL, "Ana Owner", true));

        authProvider.expect(requestTo(AUTH_PROVIDER + "/auth/v1/signup"))
                .andExpect(method(HttpMethod.POST))
                .andExpect(jsonPath("$.data.name").value("Ana Owner"))
                .andExpect(jsonPath("$.data.signup_business_name").value("Tienda Álamo"))
                .andRespond(withSuccess("{\"id\":\"" + ownerId + "\"}", MediaType.APPLICATION_JSON));
        String session = session(ownerId, "Tienda Álamo");
        authProvider.expect(requestTo(AUTH_PROVIDER + "/auth/v1/verify"))
                .andExpect(jsonPath("$.token").value("fixture-confirmation"))
                .andRespond(withSuccess(session, MediaType.APPLICATION_JSON));
        expectLogin(session);
        expectLogin(session);

        mvc.perform(post("/api/v1/auth/signup").contentType(MediaType.APPLICATION_JSON).content("""
                {"email":"owner@example.test","password":"fixture-password","name":" Ana Owner ","businessName":" Tienda Álamo "}
                """))
                .andExpect(status().isOk());
        assertThat(profiles.findById(ownerId).orElseThrow().getEcosystemId()).isNull();

        mvc.perform(post("/api/v1/auth/confirm-email").contentType(MediaType.APPLICATION_JSON)
                .content("{\"token\":\"fixture-confirmation\"}"))
                .andExpect(status().isOk());
        UUID workspace = profiles.findById(ownerId).orElseThrow().getEcosystemId();
        CurrentUser owner = new CurrentUser(ownerId, workspace, OWNER_EMAIL, AppRole.admin, true);
        assertThat(settings.get(owner).businessName()).isEqualTo("Tienda Álamo");

        login();
        assertThat(settings.get(owner).businessName()).isEqualTo("Tienda Álamo");
        assertThat(profiles.findById(ownerId).orElseThrow().getName()).isEqualTo("Ana Owner");

        settings.update(new SettingsUpdateRequest("Álamo Central", null, null, null, null, null,
                null, null, null, null, null), owner);
        login();
        assertThat(profiles.findById(ownerId).orElseThrow().getEcosystemId()).isEqualTo(workspace);
        assertThat(settings.get(owner).businessName()).isEqualTo("Álamo Central");
        authProvider.verify();
    }

    @Test
    void loginCanInitializeAnotherWorkspaceAndPreservesLegacyWorkspaces() throws Exception {
        UUID legacyOwnerId = UUID.randomUUID();
        profiles.save(Profile.create(legacyOwnerId, "legacy@example.test", "Existing Owner", true));
        bootstrap.assignAdminFromSignup(legacyOwnerId);
        UUID legacyWorkspace = profiles.findById(legacyOwnerId).orElseThrow().getEcosystemId();
        CurrentUser legacyOwner = new CurrentUser(legacyOwnerId, legacyWorkspace,
                "legacy@example.test", AppRole.admin, true);
        assertThat(settings.get(legacyOwner).businessName()).isEmpty();

        UUID anotherOwnerId = UUID.randomUUID();
        profiles.save(Profile.create(anotherOwnerId, OWNER_EMAIL, "Another Owner", true));
        expectLogin(session(anotherOwnerId, "North Shop"));
        login();
        UUID newWorkspace = profiles.findById(anotherOwnerId).orElseThrow().getEcosystemId();
        assertThat(newWorkspace).isNotEqualTo(legacyWorkspace);
        CurrentUser anotherOwner = new CurrentUser(anotherOwnerId, newWorkspace, OWNER_EMAIL, AppRole.admin, true);
        assertThat(settings.get(anotherOwner).businessName()).isEqualTo("North Shop");
        assertThat(settings.get(legacyOwner).businessName()).isEmpty();

        settings.update(new SettingsUpdateRequest("Legacy Shop", null, null, null, null, null,
                null, null, null, null, null), legacyOwner);
        bootstrap.ensureAdminRoleFromSignup(legacyOwnerId, "Stale Signup Name");
        assertThat(settings.get(legacyOwner).businessName()).isEqualTo("Legacy Shop");
        assertThat(settings.get(anotherOwner).businessName()).isEqualTo("North Shop");
        authProvider.verify();
    }

    private static String session(UUID id, String businessName) {
        return """
                {"access_token":"fixture-access","user":{"id":"%s","email_confirmed_at":"2026-01-01T00:00:00Z",
                "user_metadata":{"signup_business_name":"%s"}}}
                """.formatted(id, businessName);
    }

    private void expectLogin(String session) {
        authProvider.expect(requestTo(AUTH_PROVIDER + "/auth/v1/token?grant_type=password"))
                .andRespond(withSuccess(session, MediaType.APPLICATION_JSON));
    }

    private void login() throws Exception {
        mvc.perform(post("/api/v1/auth/login").contentType(MediaType.APPLICATION_JSON).content(LOGIN))
                .andExpect(status().isOk());
    }
}
