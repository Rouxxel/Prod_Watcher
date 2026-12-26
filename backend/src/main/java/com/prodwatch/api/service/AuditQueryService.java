package com.prodwatch.api.service;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import com.prodwatch.api.dto.audit.AuditEntryResponse;
import com.prodwatch.api.cache.RedisCacheKeys;
import com.prodwatch.api.cache.RedisCacheService;
import com.prodwatch.api.cache.RedisCacheTtls;
import com.prodwatch.api.entity.AuditEntry;
import com.prodwatch.api.entity.Profile;
import com.prodwatch.api.entity.WorkspaceSettings;
import com.prodwatch.api.error.ResourceNotFoundException;
import com.prodwatch.api.repository.AuditEntryRepository;
import com.prodwatch.api.repository.WorkspaceSettingsRepository;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.security.TenantContext;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AuditQueryService {

    private final WarehouseAccess access;
    private final AuditEntryRepository auditEntryRepository;
    private final WorkspaceSettingsRepository settings;
    private final AuditEntityLabelResolver entityLabelResolver;
    private final RedisCacheService cacheService;
    private final RedisCacheTtls cacheTtls;

    public AuditQueryService(
            WarehouseAccess access,
            AuditEntryRepository auditEntryRepository,
            WorkspaceSettingsRepository settings,
            AuditEntityLabelResolver entityLabelResolver,
            RedisCacheService cacheService,
            RedisCacheTtls cacheTtls) {
        this.access = access;
        this.auditEntryRepository = auditEntryRepository;
        this.settings = settings;
        this.entityLabelResolver = entityLabelResolver;
        this.cacheService = cacheService;
        this.cacheTtls = cacheTtls;
    }

    @Transactional(readOnly = true)
    public List<AuditEntryResponse> list(
            String action, String entity, UUID userId, Instant from, Instant to,
            LocalDate fromDay, LocalDate toDay, CurrentUser user) {
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
        Instant before = null;
        if (fromDay != null || toDay != null) {
            ZoneId zone = settings.findByEcosystem_Id(ecosystemId)
                    .map(WorkspaceSettings::getBusinessTimeZone).map(ZoneId::of).orElse(ZoneId.of("UTC"));
            if (fromDay != null) {
                Instant start = fromDay.atStartOfDay(zone).toInstant();
                if (from == null || start.isAfter(from)) from = start;
            }
            if (toDay != null) before = toDay.plusDays(1).atStartOfDay(zone).toInstant();
        }
        List<AuditEntry> entries = auditEntryRepository.findWithFilters(ecosystemId, action, entity, userId,
                from, to, before, user.getUserId(), access.forUser(user).workspaceWide());
        Map<String, String> labels = entityLabelResolver.resolveLabels(entries);
        return entries.stream().map(entry -> toResponse(entry, labels)).toList();
    }

    @Transactional(readOnly = true)
    public AuditEntryResponse get(UUID id, CurrentUser user) {
        if (!access.forUser(user).workspaceWide()) {
            if (!access.canReadAudit(user, id)) throw new ResourceNotFoundException("Audit entry not found");
            AuditEntry entry = load(id, user);
            return toResponse(entry, entityLabelResolver.resolveLabels(List.of(entry)));
        }
        String cacheKey = RedisCacheKeys.audit(user.getEcosystemId(), id);
        return cacheService
                .cacheGet(cacheKey, AuditEntryResponse.class)
                .orElseGet(() -> {
                    AuditEntry entry = load(id, user);
                    Map<String, String> labels = entityLabelResolver.resolveLabels(List.of(entry));
                    AuditEntryResponse response = toResponse(entry, labels);
                    cacheService.cacheSet(cacheKey, response, cacheTtls.audit());
                    return response;
                });
    }

    private AuditEntry load(UUID id, CurrentUser user) {
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
        return auditEntryRepository
                .findByIdAndEcosystem_Id(id, ecosystemId)
                .orElseThrow(() -> new ResourceNotFoundException("Audit entry not found"));
    }

    private AuditEntryResponse toResponse(AuditEntry entry, Map<String, String> labels) {
        Profile user = entry.getUser();
        String entityLabel = entry.getEntityLabel();
        if (entityLabel == null || entityLabel.isBlank()) {
            entityLabel = entityLabelResolver.resolveLabel(entry, labels);
        }
        return new AuditEntryResponse(
                entry.getId(),
                user != null ? user.getId() : null,
                user != null ? user.getName() : null,
                entry.getAction(),
                entry.getEntity(),
                entry.getEntityId(),
                entityLabel,
                entry.getCreatedAt(),
                entry.getDetails());
    }
}
