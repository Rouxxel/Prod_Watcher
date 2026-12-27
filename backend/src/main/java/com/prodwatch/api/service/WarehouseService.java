package com.prodwatch.api.service;

import java.io.IOException;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.prodwatch.api.dto.warehouse.WarehouseAddress;
import com.prodwatch.api.dto.warehouse.WarehouseAddressCheck;
import com.prodwatch.api.dto.warehouse.WarehouseAddressStatus;
import com.prodwatch.api.dto.warehouse.WarehouseCountry;
import com.prodwatch.api.dto.warehouse.WarehouseCreate;
import com.prodwatch.api.dto.warehouse.WarehouseResponse;
import com.prodwatch.api.dto.warehouse.WarehouseUpdate;
import com.prodwatch.api.cache.RedisCacheKeys;
import com.prodwatch.api.cache.RedisCacheService;
import com.prodwatch.api.cache.RedisCacheTtls;
import com.prodwatch.api.entity.Ecosystem;
import com.prodwatch.api.entity.Warehouse;
import com.prodwatch.api.error.BusinessRuleException;
import com.prodwatch.api.error.ResourceNotFoundException;
import com.prodwatch.api.error.WarehouseAddressReviewConflictException;
import com.prodwatch.api.repository.EcosystemRepository;
import com.prodwatch.api.repository.InventoryBalanceRepository;
import com.prodwatch.api.repository.ProductRepository;
import com.prodwatch.api.repository.StockMovementRepository;
import com.prodwatch.api.repository.WarehouseRepository;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.security.RoleChecker;
import com.prodwatch.api.security.TenantContext;

import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class WarehouseService {

    private final WarehouseAccess access;
    private final WarehouseRepository warehouseRepository;
    private final ProductRepository productRepository;
    private final StockMovementRepository stockMovementRepository;
    private final InventoryBalanceRepository inventoryBalanceRepository;
    private final AuditService auditService;
    private final EcosystemRepository ecosystemRepository;
    private final RedisCacheService cacheService;
    private final RedisCacheTtls cacheTtls;
    private final WarehouseAddressVerifier addressVerifier;
    private final List<WarehouseCountry> countries;
    private final Map<String, WarehouseCountry> countriesByCode;

    public WarehouseService(
            WarehouseAccess access,
            WarehouseRepository warehouseRepository,
            ProductRepository productRepository,
            StockMovementRepository stockMovementRepository,
            InventoryBalanceRepository inventoryBalanceRepository,
            AuditService auditService,
            EcosystemRepository ecosystemRepository,
            RedisCacheService cacheService,
            RedisCacheTtls cacheTtls,
            WarehouseAddressVerifier addressVerifier,
            ObjectMapper json) throws IOException {
        this.access = access;
        this.warehouseRepository = warehouseRepository;
        this.productRepository = productRepository;
        this.stockMovementRepository = stockMovementRepository;
        this.inventoryBalanceRepository = inventoryBalanceRepository;
        this.auditService = auditService;
        this.ecosystemRepository = ecosystemRepository;
        this.cacheService = cacheService;
        this.cacheTtls = cacheTtls;
        this.addressVerifier = addressVerifier;
        try (var input = new ClassPathResource("warehouse-geography/lookup.json").getInputStream()) {
            countries = List.copyOf(json.readValue(input, new TypeReference<List<WarehouseCountry>>() {}));
        }
        countriesByCode = countries.stream()
                .collect(Collectors.toUnmodifiableMap(WarehouseCountry::code, Function.identity()));
    }

    public List<WarehouseCountry> countries() {
        return countries;
    }

    public WarehouseAddressCheck checkAddress(UUID warehouseId, WarehouseAddress address, CurrentUser user) {
        if (warehouseId == null) {
            RoleChecker.requireAdmin(user);
        } else {
            load(warehouseId, user);
        }
        return new WarehouseAddressCheck(addressVerifier.verify(validateAddress(address, null), this::validLocation));
    }

    public List<WarehouseResponse> list(CurrentUser user) {
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
        WarehouseAccess.Scope scope = access.forUser(user);
        if (!scope.workspaceWide()) return listForEcosystem(ecosystemId).stream().filter(w -> scope.allows(w.id())).toList();
        String cacheKey = RedisCacheKeys.warehousesList(ecosystemId);
        return cacheService
                .cacheGetList(cacheKey, WarehouseResponse.class)
                .orElseGet(() -> {
                    List<WarehouseResponse> responses = listForEcosystem(ecosystemId);
                    cacheService.cacheSet(cacheKey, responses, cacheTtls.warehousesList());
                    return responses;
                });
    }

    public List<WarehouseResponse> listFresh(CurrentUser user) {
        var scope = access.forUser(user);
        return listForEcosystem(TenantContext.requireEcosystemId(user)).stream().filter(w -> scope.allows(w.id())).toList();
    }

    private List<WarehouseResponse> listForEcosystem(UUID ecosystemId) {
        return warehouseRepository.findAllByEcosystem_Id(ecosystemId).stream()
                .map(this::toResponse)
                .toList();
    }

    public WarehouseResponse get(UUID id, CurrentUser user) {
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
        access.forUser(user).require(id);
        String cacheKey = RedisCacheKeys.warehouse(ecosystemId, id);
        return cacheService
                .cacheGet(cacheKey, WarehouseResponse.class)
                .orElseGet(() -> {
                    WarehouseResponse response = toResponse(load(id, user));
                    cacheService.cacheSet(cacheKey, response, cacheTtls.warehouse());
                    return response;
                });
    }

    @Transactional
    public WarehouseResponse create(WarehouseCreate dto, CurrentUser user) {
        RoleChecker.requireAdmin(user);
        WarehouseAddress address = validateCreationAddress(dto);
        return create(dto, address, lockEcosystem(user), user);
    }

    @Transactional
    public WarehouseResponse initializeFirst(WarehouseCreate dto, CurrentUser user) {
        RoleChecker.requireAdmin(user);
        WarehouseAddress address = validateCreationAddress(dto);
        Ecosystem ecosystem = lockEcosystem(user);
        return warehouseRepository.findFirstByEcosystem_IdOrderByCreatedAtAscIdAsc(ecosystem.getId())
                .map(this::toResponse)
                .orElseGet(() -> create(dto, address, ecosystem, user));
    }

    private Ecosystem lockEcosystem(CurrentUser user) {
        // An empty warehouse list cannot be locked. Serialize both creation paths on the workspace row.
        return ecosystemRepository.findForUpdateById(TenantContext.requireEcosystemId(user))
                .orElseThrow(() -> new ResourceNotFoundException("Ecosystem not found"));
    }

    private WarehouseResponse create(
            WarehouseCreate dto, WarehouseAddress address, Ecosystem ecosystem, CurrentUser user) {
        String location = address == null ? dto.location() : address.streetAddress();
        Warehouse warehouse = Warehouse.create(dto.name(), location, ecosystem);
        if (address != null) {
            setVerifiedAddress(warehouse, address, dto.reviewAddress());
        }
        warehouse = warehouseRepository.save(warehouse);
        auditService.logAt(user.getUserId(), "WAREHOUSE_CREATED", "warehouse", warehouse.getId(), warehouse.getName(), warehouse.getId());
        evictWarehouseCaches(ecosystem.getId(), warehouse.getId());
        return toResponse(warehouse);
    }

    @Transactional
    public WarehouseResponse update(UUID id, WarehouseUpdate dto, CurrentUser user) {
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
        access.forUser(user).require(id);
        Warehouse warehouse = warehouseRepository.findForUpdateByIdAndEcosystem_Id(id, ecosystemId)
                .orElseThrow(() -> new ResourceNotFoundException("Warehouse not found"));
        if (dto.address() != null) {
            WarehouseAddress address = validateAddress(dto.address(), dto.location());
            setVerifiedAddress(warehouse, address, dto.reviewAddress());
        } else if (dto.reviewAddress() != null) {
            throw invalidAddress("Provide the structured address to change its review status");
        }
        if (dto.name() != null) {
            warehouse.setName(dto.name());
        }
        if (dto.location() != null) {
            if (warehouse.getCountryCode() != null) {
                throw invalidAddress("Update the structured address for this warehouse");
            }
            warehouse.setLocation(dto.location());
        }
        warehouse = warehouseRepository.save(warehouse);
        auditService.logAt(user.getUserId(), "WAREHOUSE_UPDATED", "warehouse", id, warehouse.getName(), warehouse.getId());
        evictWarehouseCaches(ecosystemId, id);
        return toResponse(warehouse);
    }

    @Transactional
    public WarehouseResponse approveAddressReview(UUID id, WarehouseAddress expectedAddress, CurrentUser user) {
        RoleChecker.requireAdmin(user);
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
        WarehouseAddress address = validateAddress(expectedAddress, null);
        Warehouse warehouse = warehouseRepository.findForUpdateByIdAndEcosystem_Id(id, ecosystemId)
                .orElseThrow(() -> new ResourceNotFoundException("Warehouse not found"));
        if (!matchesAddress(warehouse, address)) {
            throw new WarehouseAddressReviewConflictException();
        }
        if (warehouse.getAddressStatus() == WarehouseAddressStatus.REVIEW_APPROVED) {
            return toResponse(warehouse);
        }
        if (warehouse.getAddressStatus() != WarehouseAddressStatus.REVIEW_REQUESTED) {
            throw new WarehouseAddressReviewConflictException();
        }
        warehouse.setAddress(address.countryCode(), address.regionCode(), address.streetAddress(),
                WarehouseAddressStatus.REVIEW_APPROVED);
        auditService.logAt(user.getUserId(), "WAREHOUSE_ADDRESS_REVIEW_APPROVED", "warehouse", id,
                warehouse.getName(), id);
        evictWarehouseCaches(ecosystemId, id);
        return toResponse(warehouse);
    }

    @Transactional
    public void delete(UUID id, CurrentUser user) {
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
        Warehouse warehouse = load(id, user);
        if (productRepository.existsByEcosystem_IdAndDefaultWarehouse_Id(ecosystemId, id)) {
            throw new BusinessRuleException("Cannot delete warehouse assigned as default on products",
                    "WAREHOUSE_DEFAULT_FOR_PRODUCTS");
        }
        if (stockMovementRepository.existsByEcosystemIdAndWarehouseId(ecosystemId, id)) {
            throw new BusinessRuleException("Cannot delete warehouse with stock movement history",
                    "WAREHOUSE_HAS_HISTORY");
        }
        if (inventoryBalanceRepository.findById_WarehouseId(id).stream()
                .anyMatch(b -> b.getQuantity().signum() > 0)) {
            throw new BusinessRuleException("Cannot delete warehouse with remaining stock", "WAREHOUSE_HAS_STOCK");
        }
        warehouseRepository.delete(warehouse);
        auditService.logAt(user.getUserId(), "WAREHOUSE_DELETED", "warehouse", id, warehouse.getName(), warehouse.getId());
        evictWarehouseCaches(ecosystemId, id);
    }

    private void evictWarehouseCaches(UUID ecosystemId, UUID warehouseId) {
        cacheService.cacheDelete(RedisCacheKeys.warehousesList(ecosystemId));
        cacheService.cacheDelete(RedisCacheKeys.warehouse(ecosystemId, warehouseId));
    }

    private Warehouse load(UUID id, CurrentUser user) {
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
        access.forUser(user).require(id);
        return warehouseRepository
                .findByIdAndEcosystem_Id(id, ecosystemId)
                .orElseThrow(() -> new ResourceNotFoundException("Warehouse not found"));
    }

    private WarehouseResponse toResponse(Warehouse warehouse) {
        if (warehouse.getCountryCode() == null) {
            return new WarehouseResponse(warehouse.getId(), warehouse.getName(), warehouse.getLocation());
        }
        var address = new WarehouseAddress(
                warehouse.getCountryCode(), warehouse.getRegionCode(), warehouse.getStreetAddress());
        return new WarehouseResponse(
                warehouse.getId(), warehouse.getName(), address.streetAddress(), address, warehouse.getAddressStatus());
    }

    private WarehouseAddress validateCreationAddress(WarehouseCreate dto) {
        if (dto.address() != null) {
            return validateAddress(dto.address(), dto.location());
        }
        if (dto.reviewAddress()) {
            throw invalidAddress("Provide a structured address to flag it for review");
        }
        // Existing clients can still submit the original free-text location.
        if (dto.location() == null || dto.location().isBlank()) {
            throw invalidAddress("Provide a warehouse address");
        }
        return null;
    }

    private WarehouseAddress validateAddress(WarehouseAddress address, String legacyLocation) {
        if (legacyLocation != null || address.streetAddress() == null || address.streetAddress().isBlank()) {
            throw invalidAddress("Provide one structured address with a street address");
        }
        String countryCode = address.countryCode() == null ? "" : address.countryCode().toUpperCase(Locale.ROOT);
        WarehouseCountry country = countriesByCode.get(countryCode);
        if (country == null) {
            throw invalidAddress("Select a valid country");
        }
        String regionCode = address.regionCode() == null ? null : address.regionCode().toUpperCase(Locale.ROOT);
        if (!validLocation(countryCode, regionCode)) {
            throw invalidAddress("Select a valid region for the country");
        }
        return new WarehouseAddress(countryCode, regionCode, address.streetAddress().strip());
    }

    private boolean validLocation(String countryCode, String regionCode) {
        WarehouseCountry country = countryCode == null ? null : countriesByCode.get(countryCode);
        return country != null && (regionCode == null ? country.regions().isEmpty()
                : country.regions().stream().anyMatch(region -> region.code().equals(regionCode)));
    }

    private boolean matchesAddress(Warehouse warehouse, WarehouseAddress address) {
        return address.countryCode().equals(warehouse.getCountryCode())
                && Objects.equals(address.regionCode(), warehouse.getRegionCode())
                && address.streetAddress().equals(warehouse.getStreetAddress());
    }

    private void setVerifiedAddress(Warehouse warehouse, WarehouseAddress address, Boolean reviewRequested) {
        boolean unchanged = matchesAddress(warehouse, address);
        if (unchanged && warehouse.getAddressStatus() == WarehouseAddressStatus.VERIFIED) {
            return;
        }
        boolean review = reviewRequested != null ? reviewRequested
                : unchanged && warehouse.getAddressStatus() == WarehouseAddressStatus.REVIEW_REQUESTED;
        var result = addressVerifier.verify(address, this::validLocation);
        var status = switch (result) {
            case MATCHED -> WarehouseAddressStatus.VERIFIED;
            case UNVERIFIED -> {
                if (unchanged && warehouse.getAddressStatus() == WarehouseAddressStatus.REVIEW_APPROVED) {
                    yield WarehouseAddressStatus.REVIEW_APPROVED;
                }
                yield review ? WarehouseAddressStatus.REVIEW_REQUESTED : WarehouseAddressStatus.UNVERIFIED;
            }
            case COUNTRY_MISMATCH -> throw new BusinessRuleException(
                    "The street address conflicts with the selected country", "WAREHOUSE_ADDRESS_COUNTRY_MISMATCH");
            case REGION_MISMATCH -> throw new BusinessRuleException(
                    "The street address conflicts with the selected region", "WAREHOUSE_ADDRESS_REGION_MISMATCH");
        };
        warehouse.setAddress(address.countryCode(), address.regionCode(), address.streetAddress(), status);
    }

    private BusinessRuleException invalidAddress(String message) {
        return new BusinessRuleException(message, "INVALID_WAREHOUSE_ADDRESS");
    }
}
