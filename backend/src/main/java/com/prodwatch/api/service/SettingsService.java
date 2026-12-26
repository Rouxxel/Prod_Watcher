package com.prodwatch.api.service;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

import com.prodwatch.api.dto.settings.SettingsResponse;
import com.prodwatch.api.dto.settings.TenderExchangePolicy;
import com.prodwatch.api.dto.settings.SettingsUpdateRequest;
import com.prodwatch.api.cache.RedisCacheKeys;
import com.prodwatch.api.cache.RedisCacheService;
import com.prodwatch.api.cache.RedisCacheTtls;
import com.prodwatch.api.entity.Ecosystem;
import com.prodwatch.api.entity.Profile;
import com.prodwatch.api.entity.WorkspaceSettings;
import com.prodwatch.api.error.BusinessRuleException;
import com.prodwatch.api.error.ResourceNotFoundException;
import com.prodwatch.api.repository.ProfileRepository;
import com.prodwatch.api.repository.WorkspaceSettingsRepository;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.security.TenantContext;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class SettingsService {

    private final WorkspaceSettingsRepository workspaceSettingsRepository;
    private final ProfileRepository profileRepository;
    private final AuditService auditService;
    private final EcosystemService ecosystemService;
    private final BigDecimal defaultTaxRate;
    private final RedisCacheService cacheService;
    private final RedisCacheTtls cacheTtls;

    public SettingsService(
            WorkspaceSettingsRepository workspaceSettingsRepository,
            ProfileRepository profileRepository,
            AuditService auditService,
            EcosystemService ecosystemService,
            RedisCacheService cacheService,
            RedisCacheTtls cacheTtls,
            @Value("${prodwatch.pos.tax-rate:0.16}") BigDecimal defaultTaxRate) {
        this.workspaceSettingsRepository = workspaceSettingsRepository;
        this.profileRepository = profileRepository;
        this.auditService = auditService;
        this.ecosystemService = ecosystemService;
        this.cacheService = cacheService;
        this.cacheTtls = cacheTtls;
        this.defaultTaxRate = defaultTaxRate;
    }

    @Transactional
    public SettingsResponse get(CurrentUser user) {
        return getCachedOrLoad(TenantContext.requireEcosystemId(user));
    }

    @Transactional
    public SettingsResponse forPricing(UUID ecosystemId) {
        // Price writes and checkout use the committed settings, independent of the display cache.
        return toResponse(getOrBootstrap(ecosystemId));
    }

    @Transactional
    public SettingsResponse update(SettingsUpdateRequest dto, CurrentUser admin) {
        UUID ecosystemId = TenantContext.requireEcosystemId(admin);
        WorkspaceSettings settings = getOrBootstrap(ecosystemId);
        List<String> changes = new ArrayList<>();

        if (dto.businessName() != null && !dto.businessName().equals(settings.getBusinessName())) {
            changes.add("businessName");
            settings.setBusinessName(dto.businessName());
        }
        if (dto.contactEmail() != null && !dto.contactEmail().equals(settings.getContactEmail())) {
            changes.add("contactEmail");
            settings.setContactEmail(dto.contactEmail());
        }
        if (dto.taxRate() != null && dto.taxRate().compareTo(settings.getTaxRate()) != 0) {
            changes.add("taxRate");
            settings.setTaxRate(dto.taxRate());
        }
        if (dto.taxLabel() != null && !dto.taxLabel().equals(settings.getTaxLabel())) {
            changes.add("taxLabel");
            settings.setTaxLabel(dto.taxLabel());
        }
        if (dto.receiptFooter() != null) {
            String footer = blankToNull(dto.receiptFooter());
            if (!Objects.equals(footer, settings.getReceiptFooter())) {
                changes.add("receiptFooter");
                settings.setReceiptFooter(footer);
            }
        }
        if (dto.receiptLogoUrl() != null) {
            String logoUrl = blankToNull(dto.receiptLogoUrl());
            if (!Objects.equals(logoUrl, settings.getReceiptLogoUrl())) {
                changes.add("receiptLogoUrl");
                settings.setReceiptLogoUrl(logoUrl);
            }
        }
        if (dto.businessMode() != null && !dto.businessMode().equals(settings.getBusinessMode())) {
            changes.add("businessMode");
            settings.setBusinessMode(dto.businessMode());
        }

        if (dto.businessCountry() != null && !dto.businessCountry().equals(settings.getBusinessCountry())) {
            changes.add("businessCountry");
            settings.setBusinessCountry(dto.businessCountry());
        }
        if (dto.baseCurrency() != null && !dto.baseCurrency().equals(settings.getBaseCurrency())) {
            changes.add("baseCurrency");
            settings.setBaseCurrency(dto.baseCurrency());
        }
        if (dto.businessTimeZone() != null && !dto.businessTimeZone().equals(settings.getBusinessTimeZone())) {
            changes.add("businessTimeZone");
            settings.setBusinessTimeZone(dto.businessTimeZone());
        }
        if (dto.salesEnabled() != null && !dto.salesEnabled().equals(settings.isSalesEnabled())) {
            changes.add("salesEnabled");
            settings.setSalesEnabled(dto.salesEnabled());
        }

        if (dto.acceptedTenderCurrencies() != null) {
            List<String> currencies = dto.acceptedTenderCurrencies().stream().distinct().toList();
            if (!currencies.equals(settings.getAcceptedTenderCurrencies())) {
                changes.add("acceptedTenderCurrencies");
                settings.setAcceptedTenderCurrencies(currencies);
            }
        }
        if (dto.tenderExchangePolicy() != null) {
            var policy = validatedPolicy(dto.tenderExchangePolicy());
            if (!policy.equals(settings.getTenderExchangePolicy())) {
                changes.add("tenderExchangePolicy");
                settings.setTenderExchangePolicy(policy);
            }
        }

        Profile updater = profileRepository
                .findById(admin.getUserId())
                .orElseThrow(() -> new ResourceNotFoundException("Profile not found"));
        settings.setUpdatedBy(updater);
        settings = workspaceSettingsRepository.save(settings);

        if (!changes.isEmpty()) {
            auditService.log(
                    admin.getUserId(),
                    "SETTINGS_UPDATED",
                    "settings",
                    settings.getId(),
                    String.join(", ", changes));
        }

        cacheService.cacheDelete(RedisCacheKeys.settings(ecosystemId));
        return toResponse(settings);
    }

    private SettingsResponse getCachedOrLoad(UUID ecosystemId) {
        String cacheKey = RedisCacheKeys.settings(ecosystemId);
        return cacheService
                .cacheGet(cacheKey, SettingsResponse.class)
                .orElseGet(() -> {
                    SettingsResponse response = toResponse(getOrBootstrap(ecosystemId));
                    cacheService.cacheSet(cacheKey, response, cacheTtls.settings());
                    return response;
                });
    }

    void initializeBusinessName(Ecosystem newWorkspace, String businessName) {
        WorkspaceSettings settings = WorkspaceSettings.createDefault(newWorkspace, defaultTaxRate);
        settings.setBusinessName(businessName);
        workspaceSettingsRepository.save(settings);
    }

    private WorkspaceSettings getOrBootstrap(UUID ecosystemId) {
        return workspaceSettingsRepository
                .findByEcosystem_Id(ecosystemId)
                .orElseGet(() -> {
                    Ecosystem ecosystem = ecosystemService.requireById(ecosystemId);
                    return workspaceSettingsRepository.save(
                            WorkspaceSettings.createDefault(ecosystem, defaultTaxRate));
                });
    }

    private SettingsResponse toResponse(WorkspaceSettings settings) {
        return new SettingsResponse(
                settings.getBusinessName(),
                settings.getContactEmail(),
                settings.getTaxRate(),
                settings.getTaxLabel(),
                settings.getReceiptFooter(),
                settings.getReceiptLogoUrl(),
                settings.getBusinessMode(),
                settings.getBusinessCountry(),
                settings.getBaseCurrency(),
                settings.getBusinessTimeZone(),
                settings.isSalesEnabled(),
                settings.getUpdatedAt(),
                settings.getAcceptedTenderCurrencies(),
                settings.getTenderExchangePolicy());
    }

    private static TenderExchangePolicy validatedPolicy(TenderExchangePolicy policy) {
        var pairs = new HashSet<List<String>>();
        for (var rate : policy.rates()) {
            List<String> pair = List.of(rate.fromCurrency(), rate.toCurrency()).stream().sorted().toList();
            if (rate.fromCurrency().equals(rate.toCurrency()) || !pairs.add(pair)) {
                throw new BusinessRuleException("Use one exchange rate per pair of distinct currencies",
                        "INVALID_TENDER_POLICY");
            }
        }
        return new TenderExchangePolicy(policy.maxRateAgeSeconds(), List.copyOf(policy.rates()));
    }

    private static String blankToNull(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }
}
