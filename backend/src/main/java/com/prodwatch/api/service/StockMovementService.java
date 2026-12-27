package com.prodwatch.api.service;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

import com.prodwatch.api.dto.movement.StockMovementCreate;
import com.prodwatch.api.dto.movement.StockMovementResponse;
import com.prodwatch.api.cache.RedisCacheKeys;
import com.prodwatch.api.cache.RedisCacheService;
import com.prodwatch.api.cache.RedisCacheTtls;
import com.prodwatch.api.entity.Product;
import com.prodwatch.api.entity.Profile;
import com.prodwatch.api.entity.StockMovement;
import com.prodwatch.api.entity.StockMovementType;
import com.prodwatch.api.entity.Warehouse;
import com.prodwatch.api.error.BusinessRuleException;
import com.prodwatch.api.error.ResourceNotFoundException;
import com.prodwatch.api.repository.ProductRepository;
import com.prodwatch.api.repository.InventoryCostPosting;
import com.prodwatch.api.repository.InventoryCostPosting.Inbound;
import com.prodwatch.api.repository.ProfileRepository;
import com.prodwatch.api.repository.StockMovementRepository;
import com.prodwatch.api.repository.WarehouseRepository;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.security.TenantContext;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class StockMovementService {

    private final WarehouseAccess access;
    private final StockMovementRepository stockMovementRepository;
    private final InventoryCostPosting costs;
    private final ProductRepository productRepository;
    private final WarehouseRepository warehouseRepository;
    private final ProfileRepository profileRepository;
    private final InventoryBalanceService inventoryBalanceService;
    private final AuditService auditService;
    private final RedisCacheService cacheService;
    private final RedisCacheTtls cacheTtls;

    public StockMovementService(
            WarehouseAccess access,
            StockMovementRepository stockMovementRepository,
            InventoryCostPosting costs,
            ProductRepository productRepository,
            WarehouseRepository warehouseRepository,
            ProfileRepository profileRepository,
            InventoryBalanceService inventoryBalanceService,
            AuditService auditService,
            RedisCacheService cacheService,
            RedisCacheTtls cacheTtls) {
        this.access = access;
        this.stockMovementRepository = stockMovementRepository;
        this.costs = costs;
        this.productRepository = productRepository;
        this.warehouseRepository = warehouseRepository;
        this.profileRepository = profileRepository;
        this.inventoryBalanceService = inventoryBalanceService;
        this.auditService = auditService;
        this.cacheService = cacheService;
        this.cacheTtls = cacheTtls;
    }

    @Transactional(readOnly = true)
    public List<StockMovementResponse> list(
            UUID productId,
            UUID warehouseId,
            StockMovementType type,
            Instant from,
            Instant to,
            CurrentUser user) {
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
        var scope = access.forUser(user);
        if (warehouseId != null) scope.require(warehouseId);
        return stockMovementRepository
                .findWithFilters(ecosystemId, productId, warehouseId, type == null ? null : type.name(), from, to,
                        scope.workspaceWide(), scope.sites())
                .stream()
                .map(this::toResponse)
                .toList();
    }

    @Transactional(readOnly = true)
    public StockMovementResponse get(UUID id, CurrentUser user) {
        var scope = access.forUser(user);
        if (!scope.workspaceWide()) {
            var movement = toResponse(load(id, user));
            if (!scope.allowsMovement(movement.fromWarehouseId(), movement.toWarehouseId()))
                throw new ResourceNotFoundException("Stock movement not found");
            return movement;
        }
        String cacheKey = RedisCacheKeys.movement(user.getEcosystemId(), id);
        return cacheService
                .cacheGet(cacheKey, StockMovementResponse.class)
                .orElseGet(() -> {
                    StockMovementResponse response = toResponse(load(id, user));
                    cacheService.cacheSet(cacheKey, response, cacheTtls.movement());
                    return response;
                });
    }

    @Transactional
    public StockMovementResponse create(StockMovementCreate dto, CurrentUser user) {
        return create(dto, user, null);
    }

    StockMovementResponse create(StockMovementCreate dto, CurrentUser user, Inbound cost) {
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
        var scope = access.forUser(user);
        if (dto.fromWarehouseId() != null) scope.require(dto.fromWarehouseId());
        if (dto.toWarehouseId() != null) scope.require(dto.toWarehouseId());
        Product product = productRepository
                .findForUpdateByIdAndEcosystem_Id(dto.productId(), ecosystemId)
                .orElseThrow(() -> new ResourceNotFoundException("Product not found"));
        BigDecimal quantity = StockQuantity.validate(product, dto.qty());
        Profile profile = profileRepository
                .findByIdAndEcosystem_Id(user.getUserId(), ecosystemId)
                .orElseThrow(() -> new ResourceNotFoundException("Profile not found"));

        Warehouse fromWarehouse = null;
        Warehouse toWarehouse = null;

        switch (dto.type()) {
            case IN -> {
                if (dto.toWarehouseId() == null) {
                    throw new BusinessRuleException("IN movement requires toWarehouseId",
                            "MOVEMENT_DESTINATION_REQUIRED");
                }
                if (dto.provider() == null || dto.provider().isBlank()) {
                    throw new BusinessRuleException("IN movement requires provider", "MOVEMENT_PROVIDER_REQUIRED");
                }
                if (dto.recipient() != null && !dto.recipient().isBlank()) {
                    throw new BusinessRuleException("Recipient is only allowed for OUT movements",
                            "MOVEMENT_RECIPIENT_NOT_ALLOWED");
                }
                toWarehouse = loadWarehouse(dto.toWarehouseId(), ecosystemId);
            }
            case OUT -> {
                if (dto.fromWarehouseId() == null) {
                    throw new BusinessRuleException("OUT movement requires fromWarehouseId",
                            "MOVEMENT_SOURCE_REQUIRED");
                }
                if (dto.recipient() == null || dto.recipient().isBlank()) {
                    throw new BusinessRuleException("OUT movement requires recipient",
                            "MOVEMENT_RECIPIENT_REQUIRED");
                }
                if (dto.provider() != null && !dto.provider().isBlank()) {
                    throw new BusinessRuleException("Provider is only allowed for IN movements",
                            "MOVEMENT_PROVIDER_NOT_ALLOWED");
                }
                fromWarehouse = loadWarehouse(dto.fromWarehouseId(), ecosystemId);
                inventoryBalanceService.assertSufficientStock(product.getId(), fromWarehouse.getId(), quantity);
            }
            case TRANSFER -> {
                if (dto.fromWarehouseId() == null || dto.toWarehouseId() == null) {
                    throw new BusinessRuleException("TRANSFER requires fromWarehouseId and toWarehouseId",
                            "MOVEMENT_TRANSFER_LOCATIONS_REQUIRED");
                }
                if (dto.fromWarehouseId().equals(dto.toWarehouseId())) {
                    throw new BusinessRuleException("TRANSFER warehouses must differ",
                            "MOVEMENT_TRANSFER_SAME_WAREHOUSE");
                }
                fromWarehouse = loadWarehouse(dto.fromWarehouseId(), ecosystemId);
                toWarehouse = loadWarehouse(dto.toWarehouseId(), ecosystemId);
                inventoryBalanceService.assertSufficientStock(product.getId(), fromWarehouse.getId(), quantity);
            }
            case ADJUSTMENT -> {
                if (dto.fromWarehouseId() != null && dto.toWarehouseId() != null) {
                    throw new BusinessRuleException("ADJUSTMENT requires only one warehouse",
                            "MOVEMENT_ADJUSTMENT_LOCATION_REQUIRED");
                }
                if (dto.fromWarehouseId() == null && dto.toWarehouseId() == null) {
                    throw new BusinessRuleException("ADJUSTMENT requires fromWarehouseId or toWarehouseId",
                            "MOVEMENT_ADJUSTMENT_LOCATION_REQUIRED");
                }
                if (dto.fromWarehouseId() != null) {
                    fromWarehouse = loadWarehouse(dto.fromWarehouseId(), ecosystemId);
                    inventoryBalanceService.assertSufficientStock(
                            product.getId(), fromWarehouse.getId(), quantity);
                } else {
                    toWarehouse = loadWarehouse(dto.toWarehouseId(), ecosystemId);
                }
            }
        }

        StockMovement movement = stockMovementRepository.save(StockMovement.create(
                dto.type(),
                product,
                quantity,
                fromWarehouse,
                toWarehouse,
                profile,
                normalizeProvider(dto.type(), dto.provider()),
                normalizeRecipient(dto.type(), dto.recipient()),
                dto.note()));
        if (cost != null) costs.inbound(movement.getId(), cost);

        auditService.logAt(user.getUserId(), auditAction(dto.type()), "movement", movement.getId(), product.getSku(), dto.fromWarehouseId(), dto.toWarehouseId());
        inventoryBalanceService.evictStockDisplayForMovement(
                ecosystemId,
                product.getId(),
                fromWarehouse != null ? fromWarehouse.getId() : null,
                toWarehouse != null ? toWarehouse.getId() : null);
        return toResponse(movement);
    }

    private StockMovement load(UUID id, CurrentUser user) {
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
        return stockMovementRepository
                .findByIdAndEcosystem_Id(id, ecosystemId)
                .orElseThrow(() -> new ResourceNotFoundException("Stock movement not found"));
    }

    private Warehouse loadWarehouse(UUID id, UUID ecosystemId) {
        return warehouseRepository
                .findByIdAndEcosystem_Id(id, ecosystemId)
                .orElseThrow(() -> new ResourceNotFoundException("Warehouse not found"));
    }

    private static String normalizeProvider(StockMovementType type, String provider) {
        if (type != StockMovementType.IN) {
            return null;
        }
        return provider == null ? null : provider.trim();
    }

    private static String normalizeRecipient(StockMovementType type, String recipient) {
        if (type != StockMovementType.OUT) {
            return null;
        }
        return recipient == null ? null : recipient.trim();
    }

    private static String auditAction(StockMovementType type) {
        return switch (type) {
            case IN -> "STOCK_RECEIVED";
            case OUT -> "STOCK_ISSUED";
            case TRANSFER -> "STOCK_TRANSFERRED";
            case ADJUSTMENT -> "STOCK_ADJUSTED";
        };
    }

    private StockMovementResponse toResponse(StockMovement movement) {
        Profile user = movement.getUser();
        return new StockMovementResponse(
                movement.getId(),
                movement.getType(),
                movement.getProduct().getId(),
                movement.getProduct().getName(),
                movement.getQty(),
                movement.getFromWarehouse() != null ? movement.getFromWarehouse().getId() : null,
                movement.getToWarehouse() != null ? movement.getToWarehouse().getId() : null,
                movement.getProvider(),
                movement.getRecipient(),
                user != null ? user.getId() : null,
                user != null ? user.getName() : null,
                movement.getCreatedAt(),
                movement.getNote());
    }
}
