package com.prodwatch.api.service;

import java.util.List;
import java.util.UUID;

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
import com.prodwatch.api.repository.EcosystemRepository;
import com.prodwatch.api.repository.InventoryBalanceRepository;
import com.prodwatch.api.repository.ProductRepository;
import com.prodwatch.api.repository.StockMovementRepository;
import com.prodwatch.api.repository.WarehouseRepository;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.security.RoleChecker;
import com.prodwatch.api.security.TenantContext;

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

    public WarehouseService(
            WarehouseAccess access,
            WarehouseRepository warehouseRepository,
            ProductRepository productRepository,
            StockMovementRepository stockMovementRepository,
            InventoryBalanceRepository inventoryBalanceRepository,
            AuditService auditService,
            EcosystemRepository ecosystemRepository,
            RedisCacheService cacheService,
            RedisCacheTtls cacheTtls) {
        this.access = access;
        this.warehouseRepository = warehouseRepository;
        this.productRepository = productRepository;
        this.stockMovementRepository = stockMovementRepository;
        this.inventoryBalanceRepository = inventoryBalanceRepository;
        this.auditService = auditService;
        this.ecosystemRepository = ecosystemRepository;
        this.cacheService = cacheService;
        this.cacheTtls = cacheTtls;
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
        return create(dto, lockEcosystem(user), user);
    }

    @Transactional
    public WarehouseResponse initializeFirst(WarehouseCreate dto, CurrentUser user) {
        RoleChecker.requireAdmin(user);
        Ecosystem ecosystem = lockEcosystem(user);
        return warehouseRepository.findFirstByEcosystem_IdOrderByCreatedAtAscIdAsc(ecosystem.getId())
                .map(this::toResponse)
                .orElseGet(() -> create(dto, ecosystem, user));
    }

    private Ecosystem lockEcosystem(CurrentUser user) {
        // An empty warehouse list cannot be locked. Serialize both creation paths on the workspace row.
        return ecosystemRepository.findForUpdateById(TenantContext.requireEcosystemId(user))
                .orElseThrow(() -> new ResourceNotFoundException("Ecosystem not found"));
    }

    private WarehouseResponse create(WarehouseCreate dto, Ecosystem ecosystem, CurrentUser user) {
        Warehouse warehouse = warehouseRepository.save(Warehouse.create(dto.name(), dto.location(), ecosystem));
        auditService.logAt(user.getUserId(), "WAREHOUSE_CREATED", "warehouse", warehouse.getId(), warehouse.getName(), warehouse.getId());
        evictWarehouseCaches(ecosystem.getId(), warehouse.getId());
        return toResponse(warehouse);
    }

    @Transactional
    public WarehouseResponse update(UUID id, WarehouseUpdate dto, CurrentUser user) {
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
        Warehouse warehouse = load(id, user);
        if (dto.name() != null) {
            warehouse.setName(dto.name());
        }
        if (dto.location() != null) {
            warehouse.setLocation(dto.location());
        }
        warehouse = warehouseRepository.save(warehouse);
        auditService.logAt(user.getUserId(), "WAREHOUSE_UPDATED", "warehouse", id, warehouse.getName(), warehouse.getId());
        evictWarehouseCaches(ecosystemId, id);
        return toResponse(warehouse);
    }

    @Transactional
    public void delete(UUID id, CurrentUser user) {
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
        Warehouse warehouse = load(id, user);
        if (productRepository.existsByEcosystem_IdAndDefaultWarehouse_Id(ecosystemId, id)) {
            throw new BusinessRuleException("Cannot delete warehouse assigned as default on products");
        }
        if (stockMovementRepository.existsByEcosystemIdAndWarehouseId(ecosystemId, id)) {
            throw new BusinessRuleException("Cannot delete warehouse with stock movement history");
        }
        if (inventoryBalanceRepository.findById_WarehouseId(id).stream()
                .anyMatch(b -> b.getQuantity().signum() > 0)) {
            throw new BusinessRuleException("Cannot delete warehouse with remaining stock");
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
        return new WarehouseResponse(warehouse.getId(), warehouse.getName(), warehouse.getLocation());
    }
}
