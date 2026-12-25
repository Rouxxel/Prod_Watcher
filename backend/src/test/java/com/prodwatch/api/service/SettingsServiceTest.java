package com.prodwatch.api.service;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.util.List;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.prodwatch.api.dto.settings.SettingsResponse;
import com.prodwatch.api.dto.settings.SettingsUpdateRequest;
import com.prodwatch.api.entity.AppRole;
import com.prodwatch.api.repository.AuditEntryRepository;
import com.prodwatch.api.repository.EcosystemRepository;
import com.prodwatch.api.repository.ProfileRepository;
import com.prodwatch.api.repository.UserRoleRepository;
import com.prodwatch.api.repository.WorkspaceSettingsRepository;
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

@SpringBootTest
@ActiveProfiles("test")
@Transactional
class SettingsServiceTest extends AbstractIntegrationTest {

    @Autowired
    private SettingsService settingsService;

    @Autowired
    private WorkspaceSettingsRepository workspaceSettingsRepository;

    @Autowired
    private ProfileRepository profileRepository;

    @Autowired
    private UserRoleRepository userRoleRepository;

    @Autowired
    private EcosystemRepository ecosystemRepository;

    @Autowired
    private AuditEntryRepository auditEntryRepository;

    @Autowired
    private EntityManager entityManager;

    @Autowired
    private ObjectMapper objectMapper;

    private CurrentUser admin;

    @BeforeEach
    void setUp() {
        TestFixtures.seedUser(profileRepository, userRoleRepository, ecosystemRepository, TestFixtures.ADMIN_ID, AppRole.admin);
        admin = TestFixtures.currentUser(TestFixtures.ADMIN_ID, AppRole.admin);
    }

    @Test
    void getReturnsSeededSettings() {
        var response = settingsService.get(admin);

        assertThat(response.businessName()).isEqualTo("ProdWatch Demo Co.");
        assertThat(response.taxRate()).isEqualByComparingTo("0.16");
        assertThat(response.taxLabel()).isEqualTo("VAT");
        assertThat(response.businessMode()).isEqualTo("auto");
    }

    @Test
    void regionalSettingsRoundTripIndependentlyPerTenant() {
        var other = TestFixtures.otherEcosystem(ecosystemRepository);
        TestFixtures.seedUserInEcosystem(profileRepository, userRoleRepository, other,
                TestFixtures.OTHER_ADMIN_ID, AppRole.admin);
        var otherAdmin = TestFixtures.currentUser(TestFixtures.OTHER_ADMIN_ID, other.getId(), AppRole.admin);
        settingsService.update(new SettingsUpdateRequest(
                null, null, null, null, null, null, null, "DE", "EUR", "Europe/Berlin", false), admin);
        settingsService.update(new SettingsUpdateRequest(
                null, null, null, null, null, null, null, "VE", "VES", "America/Caracas", true), otherAdmin);
        settingsService.update(new SettingsUpdateRequest(
                null, null, null, "VAT", null, null, null, null, null, null, null), admin);
        entityManager.flush();
        entityManager.clear();

        var german = settingsService.get(admin);
        assertThat(german.businessCountry()).isEqualTo("DE");
        assertThat(german.baseCurrency()).isEqualTo("EUR");
        assertThat(german.businessTimeZone()).isEqualTo("Europe/Berlin");
        assertThat(german.salesEnabled()).isFalse();
        var venezuelan = settingsService.get(otherAdmin);
        assertThat(venezuelan.businessCountry()).isEqualTo("VE");
        assertThat(venezuelan.baseCurrency()).isEqualTo("VES");
        assertThat(venezuelan.businessTimeZone()).isEqualTo("America/Caracas");
        assertThat(venezuelan.salesEnabled()).isTrue();
    }

    @Test
    void legacySettingsHaveNoAssumedRegionAndRetainCheckout() throws Exception {
        var stored = settingsService.get(admin);
        var cached = objectMapper.readValue("{\"businessMode\":\"auto\"}", SettingsResponse.class);
        for (var settings : List.of(stored, cached)) {
            assertThat(settings.businessCountry()).isNull();
            assertThat(settings.baseCurrency()).isNull();
            assertThat(settings.businessTimeZone()).isNull();
            assertThat(settings.salesEnabled()).isTrue();
        }
    }

    @Test
    void updateChangesTaxRateAndLogsAudit() {
        long before = auditEntryRepository.count();

        var response = settingsService.update(new SettingsUpdateRequest(
                null, null, new BigDecimal("0.10"), null, null, null, null, null, null, null, null), admin);

        assertThat(response.taxRate()).isEqualByComparingTo("0.10");
        assertThat(auditEntryRepository.count()).isGreaterThan(before);
        assertThat(auditEntryRepository.findAll().stream()
                        .anyMatch(e -> "SETTINGS_UPDATED".equals(e.getAction())))
                .isTrue();
    }

    @Test
    void bootstrapCreatesRowWhenMissing() {
        workspaceSettingsRepository.deleteById(TestFixtures.WORKSPACE_SETTINGS_ID);
        entityManager.flush();
        entityManager.clear();
        assertThat(workspaceSettingsRepository.findByEcosystem_Id(TestFixtures.DEMO_ECOSYSTEM_ID))
                .isEmpty();

        var response = settingsService.get(admin);

        assertThat(response.taxRate()).isEqualByComparingTo("0.16");
        assertThat(response.businessName()).isEmpty();
        assertThat(response.contactEmail()).isEmpty();
        assertThat(response.businessMode()).isEqualTo("auto");
        assertThat(response.taxLabel()).isEqualTo("Tax");
        assertThat(workspaceSettingsRepository.findByEcosystem_Id(TestFixtures.DEMO_ECOSYSTEM_ID))
                .isPresent();
    }
}
