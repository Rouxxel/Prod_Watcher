package com.prodwatch.api.service;

import java.util.Arrays;
import java.util.Objects;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;

import com.prodwatch.api.entity.AuditEntry;
import com.prodwatch.api.entity.Profile;
import com.prodwatch.api.error.ResourceNotFoundException;
import com.prodwatch.api.repository.AuditEntryRepository;
import com.prodwatch.api.repository.ProfileRepository;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AuditService {

    private final JdbcTemplate jdbc;
    private final AuditEntryRepository auditEntryRepository;
    private final ProfileRepository profileRepository;

    public AuditService(JdbcTemplate jdbc, AuditEntryRepository auditEntryRepository, ProfileRepository profileRepository) {
        this.jdbc = jdbc;
        this.auditEntryRepository = auditEntryRepository;
        this.profileRepository = profileRepository;
    }

    @Transactional
    public void log(UUID userId, String action, String entity, UUID entityId, String details) {
        log(userId, action, entity, entityId, details, null);
    }

    @Transactional
    public void log(
            UUID userId, String action, String entity, UUID entityId, String details, String entityLabel) {
        save(userId, action, entity, entityId, details, entityLabel);
    }

    @Transactional
    public void logAt(UUID userId, String action, String entity, UUID entityId, String details, UUID... sites) {
        AuditEntry entry = save(userId, action, entity, entityId, details, null);
        if (Arrays.stream(sites).allMatch(Objects::isNull)) return;
        auditEntryRepository.flush();
        jdbc.batchUpdate("insert into audit_warehouse_sites(ecosystem_id, audit_id, warehouse_id) values (?, ?, ?)",
                Arrays.stream(sites).filter(Objects::nonNull).distinct()
                        .map(site -> new Object[]{entry.getEcosystem().getId(), entry.getId(), site}).toList());
    }

    private AuditEntry save(UUID userId, String action, String entity, UUID entityId, String details, String entityLabel) {
        Profile user = profileRepository
                .findById(userId)
                .orElseThrow(() -> new ResourceNotFoundException("Profile not found"));
        return auditEntryRepository.save(AuditEntry.create(user, action, entity, entityId, details, entityLabel));
    }
}
