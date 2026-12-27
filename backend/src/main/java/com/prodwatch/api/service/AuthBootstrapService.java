package com.prodwatch.api.service;

import java.util.UUID;

import com.prodwatch.api.entity.AppRole;
import com.prodwatch.api.entity.Ecosystem;
import com.prodwatch.api.entity.Profile;
import com.prodwatch.api.entity.UserRole;
import com.prodwatch.api.error.BusinessRuleException;
import com.prodwatch.api.repository.ProfileRepository;
import com.prodwatch.api.repository.UserRoleRepository;

import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AuthBootstrapService {

    private final UserRoleRepository userRoleRepository;
    private final ProfileRepository profileRepository;
    private final EcosystemService ecosystemService;
    private final AuthContextService authContextService;
    private final SettingsService settingsService;
    private final EntityManager entityManager;

    public AuthBootstrapService(
            UserRoleRepository userRoleRepository,
            ProfileRepository profileRepository,
            EcosystemService ecosystemService,
            AuthContextService authContextService,
            SettingsService settingsService,
            EntityManager entityManager) {
        this.userRoleRepository = userRoleRepository;
        this.profileRepository = profileRepository;
        this.ecosystemService = ecosystemService;
        this.authContextService = authContextService;
        this.settingsService = settingsService;
        this.entityManager = entityManager;
    }

    /** Public sign-up is always available; each confirmed sign-up receives the admin role. */
    public boolean isSignupAllowed() {
        return true;
    }

    @Transactional
    public void assignAdminFromSignup(UUID userId) {
        createEcosystemIfAbsent(userId);
        assignAdminRole(userId);
        authContextService.evict(userId);
    }

    /** Public sign-up users receive admin; idempotent if role already exists. */
    @Transactional
    public void ensureAdminRoleFromSignup(UUID userId, String signupBusinessName) {
        createEcosystemIfAbsent(userId, signupBusinessName);
        if (userRoleRepository.findByUser_Id(userId).isPresent()) {
            authContextService.evict(userId);
            return;
        }
        assignAdminRole(userId);
        authContextService.evict(userId);
    }

    @Transactional
    public Ecosystem createEcosystemIfAbsent(UUID userId) {
        return createEcosystemIfAbsent(userId, null);
    }

    private Ecosystem createEcosystemIfAbsent(UUID userId, String signupBusinessName) {
        // Confirmation and login may both try to bootstrap the same profile.
        Profile profile = entityManager
                .createQuery("SELECT p FROM Profile p WHERE p.id = :id", Profile.class)
                .setParameter("id", userId)
                .setLockMode(LockModeType.PESSIMISTIC_WRITE)
                .getResultList()
                .stream()
                .findFirst()
                .orElseThrow(() -> new BusinessRuleException("Profile not found for user", "AUTH_PROFILE_UNAVAILABLE"));

        if (profile.getEcosystem() != null) {
            return profile.getEcosystem();
        }

        Ecosystem ecosystem = ecosystemService.createForOwner(userId, profile.getName() + "'s workspace");
        if (signupBusinessName != null) {
            settingsService.initializeBusinessName(ecosystem, signupBusinessName);
        }
        return ecosystem;
    }

    private void assignAdminRole(UUID userId) {
        Profile profile = profileRepository
                .findById(userId)
                .orElseThrow(() -> new BusinessRuleException("Profile not found for user", "AUTH_PROFILE_UNAVAILABLE"));

        userRoleRepository
                .findByUser_Id(userId)
                .ifPresentOrElse(
                        existing -> {
                            existing.setRole(AppRole.admin);
                            userRoleRepository.save(existing);
                        },
                        () -> userRoleRepository.save(new UserRole(profile, AppRole.admin)));
    }
}
