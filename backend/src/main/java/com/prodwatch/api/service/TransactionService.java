package com.prodwatch.api.service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

import com.prodwatch.api.dto.settings.CurrencyUnit;
import com.prodwatch.api.dto.settings.SettingsResponse;
import com.prodwatch.api.dto.transaction.CartItemDto;
import com.prodwatch.api.dto.transaction.TransactionCreate;
import com.prodwatch.api.dto.transaction.TransactionResponse;
import com.prodwatch.api.cache.RedisCacheKeys;
import com.prodwatch.api.cache.RedisCacheService;
import com.prodwatch.api.cache.RedisCacheTtls;
import com.prodwatch.api.entity.InventoryBalanceId;
import com.prodwatch.api.entity.Product;
import com.prodwatch.api.entity.Profile;
import com.prodwatch.api.entity.StockMovementType;
import com.prodwatch.api.entity.Transaction;
import com.prodwatch.api.entity.TransactionLineItem;
import com.prodwatch.api.entity.TransactionStatus;
import com.prodwatch.api.entity.Warehouse;
import com.prodwatch.api.error.BusinessRuleException;
import com.prodwatch.api.error.ResourceNotFoundException;
import com.prodwatch.api.repository.ProductRepository;
import com.prodwatch.api.repository.ProfileRepository;
import com.prodwatch.api.repository.StockMovementRepository;
import com.prodwatch.api.repository.TransactionRepository;
import com.prodwatch.api.repository.WarehouseRepository;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.security.TenantContext;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class TransactionService {

    private final WarehouseAccess access;
    private final TransactionRepository transactionRepository;
    private final ProductRepository productRepository;
    private final ProfileRepository profileRepository;
    private final StockMovementRepository stockMovementRepository;
    private final WarehouseRepository warehouseRepository;
    private final InventoryBalanceService inventoryBalanceService;
    private final AuditService auditService;
    private final SettingsService settingsService;
    private final UUID posWarehouseId;
    private final RedisCacheService cacheService;
    private final RedisCacheTtls cacheTtls;

    public TransactionService(
            WarehouseAccess access,
            TransactionRepository transactionRepository,
            ProductRepository productRepository,
            ProfileRepository profileRepository,
            StockMovementRepository stockMovementRepository,
            WarehouseRepository warehouseRepository,
            InventoryBalanceService inventoryBalanceService,
            AuditService auditService,
            SettingsService settingsService,
            RedisCacheService cacheService,
            RedisCacheTtls cacheTtls,
            @Value("${prodwatch.pos.warehouse-id:#{null}}") UUID posWarehouseId) {
        this.access = access;
        this.transactionRepository = transactionRepository;
        this.productRepository = productRepository;
        this.profileRepository = profileRepository;
        this.stockMovementRepository = stockMovementRepository;
        this.warehouseRepository = warehouseRepository;
        this.inventoryBalanceService = inventoryBalanceService;
        this.auditService = auditService;
        this.settingsService = settingsService;
        this.cacheService = cacheService;
        this.cacheTtls = cacheTtls;
        this.posWarehouseId = posWarehouseId;
    }

    @Transactional(readOnly = true)
    public List<TransactionResponse> list(
            UUID cashierId, TransactionStatus status, Instant from, Instant to, CurrentUser user) {
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
        var scope = access.forUser(user);
        return transactionRepository
                .findWithFilters(ecosystemId, cashierId, status == null ? null : status.name(), from, to)
                .stream()
                .filter(tx -> visible(tx, scope))
                .map(this::toResponse)
                .toList();
    }

    @Transactional(readOnly = true)
    public TransactionResponse get(UUID id, CurrentUser user) {
        var scope = access.forUser(user);
        if (!scope.workspaceWide()) {
            Transaction tx = load(id, user);
            if (!visible(tx, scope)) throw new ResourceNotFoundException("Transaction not found");
            return toResponse(tx);
        }
        String cacheKey = RedisCacheKeys.transaction(TenantContext.requireEcosystemId(user), id);
        return cacheService
                .cacheGet(cacheKey, TransactionResponse.class)
                .orElseGet(() -> {
                    TransactionResponse response = toResponse(load(id, user));
                    cacheService.cacheSet(cacheKey, response, cacheTtls.transaction());
                    return response;
                });
    }

    @Transactional
    public TransactionResponse checkout(TransactionCreate dto, CurrentUser cashier) {
        UUID ecosystemId = TenantContext.requireEcosystemId(cashier);
        SettingsResponse settings = settingsService.forPricing(ecosystemId);
        if (!settings.salesEnabled()) {
            throw new BusinessRuleException("Sales are disabled for this workspace", "SALES_DISABLED");
        }
        Profile cashierProfile = profileRepository
                .findByIdAndEcosystem_Id(cashier.getUserId(), ecosystemId)
                .orElseThrow(() -> new ResourceNotFoundException("Profile not found"));
        Warehouse posWarehouse = resolvePosWarehouse(ecosystemId);

        List<ValidatedLine> lines = validateAndResolveLines(dto.items(), posWarehouse, ecosystemId, access.forUser(cashier));

        String currency = lines.get(0).product().getPriceCurrency();
        if (lines.stream().anyMatch(line -> !currency.equals(line.product().getPriceCurrency()))) {
            throw new BusinessRuleException("All cart items must use the same currency", "CART_PRICE_CHANGED");
        }
        if (dto.currency() != null && !currency.equals(dto.currency())) {
            throw new BusinessRuleException("Cart currency no longer matches the catalog", "CART_PRICE_CHANGED");
        }
        int scale = CurrencyUnit.find(currency).minorUnits();
        BigDecimal subtotal = lines.stream()
                .map(ValidatedLine::lineTotal)
                .reduce(BigDecimal.ZERO, BigDecimal::add)
                .setScale(scale, RoundingMode.HALF_UP);
        BigDecimal tax = subtotal
                .multiply(settings.taxRate())
                .setScale(scale, RoundingMode.HALF_UP);
        BigDecimal total = subtotal.add(tax).setScale(scale, RoundingMode.HALF_UP);

        if (total.compareTo(BigDecimal.TEN.pow(10)) >= 0) {
            throw new BusinessRuleException("Transaction total exceeds supported precision");
        }
        assertAmountMatches("subtotal", dto.subtotal(), subtotal);
        assertAmountMatches("tax", dto.tax(), tax);
        assertAmountMatches("total", dto.total(), total);

        List<TransactionLineItem> lineItems = lines.stream()
                .map(ValidatedLine::toLineItem)
                .toList();

        Transaction transaction =
                transactionRepository.save(Transaction.create(lineItems, subtotal, tax, total, cashierProfile, currency));

        for (ValidatedLine line : lines) {
            stockMovementRepository.save(com.prodwatch.api.entity.StockMovement.create(
                    StockMovementType.OUT,
                    line.product(),
                    line.quantity(),
                    line.warehouse(),
                    null,
                    cashierProfile,
                    null,
                    "POS customer",
                    "POS sale " + transaction.getId()));
        }

        auditService.logAt(
                cashier.getUserId(),
                "TRANSACTION_COMPLETED",
                "transaction",
                transaction.getId(),
                null, lines.stream().map(line -> line.warehouse().getId()).distinct().toArray(UUID[]::new));
        for (ValidatedLine line : lines) {
            inventoryBalanceService.evictStockDisplay(
                    ecosystemId, line.product().getId(), line.warehouse().getId());
        }
        return toResponse(transaction);
    }

    @Transactional
    public TransactionResponse refund(UUID id, CurrentUser user) {
        return reverse(id, user, TransactionStatus.refunded, "TRANSACTION_REFUNDED");
    }

    @Transactional
    public TransactionResponse voidTransaction(UUID id, CurrentUser user) {
        return reverse(id, user, TransactionStatus.void_, "TRANSACTION_VOIDED");
    }

    private TransactionResponse reverse(
            UUID id, CurrentUser user, TransactionStatus newStatus, String auditAction) {
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
        Transaction transaction = load(id, user);
        if (!visible(transaction, access.forUser(user))) throw new ResourceNotFoundException("Transaction not found");
        if (transaction.getStatus() != TransactionStatus.completed) {
            throw new BusinessRuleException("Only completed transactions can be reversed");
        }

        Profile actor = profileRepository
                .findByIdAndEcosystem_Id(user.getUserId(), ecosystemId)
                .orElseThrow(() -> new ResourceNotFoundException("Profile not found"));
        Warehouse posWarehouse = resolvePosWarehouse(ecosystemId);

        for (TransactionLineItem item : transaction.getItems()) {
            Product product = productRepository
                    .findByIdAndEcosystem_Id(item.productId(), ecosystemId)
                    .orElseThrow(() -> new ResourceNotFoundException("Product not found"));
            Warehouse warehouse = item.warehouseId() != null
                    ? warehouseRepository
                            .findByIdAndEcosystem_Id(item.warehouseId(), ecosystemId)
                            .orElseThrow(() -> new ResourceNotFoundException("Warehouse not found"))
                    : warehouseForProduct(product, posWarehouse);

            stockMovementRepository.save(com.prodwatch.api.entity.StockMovement.create(
                    StockMovementType.IN,
                    product,
                    item.qty(),
                    null,
                    warehouse,
                    actor,
                    "POS return",
                    null,
                    newStatus + " " + transaction.getId()));
            inventoryBalanceService.evictStockDisplay(ecosystemId, item.productId(), warehouse.getId());
        }

        transaction.setStatus(newStatus);
        if (transaction.getItems().stream().anyMatch(item -> item.warehouseId() == null)) {
            auditService.log(user.getUserId(), auditAction, "transaction", id, null);
        } else {
            auditService.logAt(user.getUserId(), auditAction, "transaction", id, null,
                    transaction.getItems().stream().map(TransactionLineItem::warehouseId).distinct().toArray(UUID[]::new));
        }
        cacheService.cacheDelete(RedisCacheKeys.transaction(ecosystemId, transaction.getId()));
        TransactionResponse response = toResponse(transaction);
        cacheService.cacheSet(RedisCacheKeys.transaction(ecosystemId, transaction.getId()), response, cacheTtls.transaction());
        return response;
    }

    private List<ValidatedLine> validateAndResolveLines(
            List<CartItemDto> items, Warehouse posWarehouse, UUID ecosystemId, WarehouseAccess.Scope scope) {
        List<ValidatedLine> lines = new ArrayList<>();
        Map<InventoryBalanceId, BigDecimal> requestedByStock = new HashMap<>();
        // Every cart acquires the SKU locks in database order before the first balance read.
        Map<UUID, Product> products = productRepository.lockForPosting(ecosystemId,
                        items.stream().map(CartItemDto::productId).distinct().toList()).stream()
                .collect(Collectors.toMap(Product::getId, Function.identity()));
        for (CartItemDto item : items) {
            Product product = products.get(item.productId());
            if (product == null) throw new ResourceNotFoundException("Product not found: " + item.productId());
            if (!product.getSku().equals(item.sku())) {
                throw new BusinessRuleException("SKU mismatch for product " + item.productId(), "CART_PRICE_CHANGED");
            }
            if (product.getPrice().compareTo(item.unitPrice()) != 0) {
                throw new BusinessRuleException("Price mismatch for product " + product.getSku(), "CART_PRICE_CHANGED");
            }

            Warehouse warehouse = resolveWarehouse(item, product, posWarehouse, ecosystemId);
            scope.require(warehouse.getId());
            BigDecimal quantity = StockQuantity.validate(product, item.qty());
            InventoryBalanceId stock = new InventoryBalanceId(product.getId(), warehouse.getId());
            BigDecimal requested = requestedByStock.merge(stock, quantity, BigDecimal::add);
            inventoryBalanceService.assertSufficientStock(product.getId(), warehouse.getId(), requested);

            BigDecimal lineTotal = product.getPrice().multiply(quantity);
            lines.add(new ValidatedLine(product, warehouse, quantity, lineTotal));
        }
        return lines;
    }

    private Warehouse resolveWarehouse(
            CartItemDto item, Product product, Warehouse posWarehouse, UUID ecosystemId) {
        if (item.warehouseId() != null) {
            return warehouseRepository
                    .findByIdAndEcosystem_Id(item.warehouseId(), ecosystemId)
                    .orElseThrow(() -> new ResourceNotFoundException("Warehouse not found"));
        }
        return warehouseForProduct(product, posWarehouse);
    }

    private Warehouse warehouseForProduct(Product product, Warehouse posWarehouse) {
        if (posWarehouse != null) {
            return posWarehouse;
        }
        return product.getDefaultWarehouse();
    }

    private Warehouse resolvePosWarehouse(UUID ecosystemId) {
        if (posWarehouseId == null) {
            return null;
        }
        return warehouseRepository
                .findByIdAndEcosystem_Id(posWarehouseId, ecosystemId)
                .orElseThrow(() -> new ResourceNotFoundException("POS warehouse not found"));
    }

    private void assertAmountMatches(String field, BigDecimal actual, BigDecimal expected) {
        if (actual.setScale(expected.scale(), RoundingMode.HALF_UP).compareTo(expected) != 0) {
            throw new BusinessRuleException("Invalid " + field + ": expected " + expected + ", got " + actual);
        }
    }

    private Transaction load(UUID id, CurrentUser user) {
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
        return transactionRepository
                .findByIdAndEcosystem_Id(id, ecosystemId)
                .orElseThrow(() -> new ResourceNotFoundException("Transaction not found"));
    }

    private static boolean visible(Transaction tx, WarehouseAccess.Scope scope) {
        return scope.workspaceWide() || (!tx.getItems().isEmpty()
                && tx.getItems().stream().allMatch(item -> scope.allows(item.warehouseId())));
    }

    private TransactionResponse toResponse(Transaction transaction) {
        List<CartItemDto> items = transaction.getItems().stream()
                .map(i -> new CartItemDto(
                        i.productId(), i.name(), i.sku(), i.qty(), i.unitPrice(), i.warehouseId()))
                .toList();
        return new TransactionResponse(
                transaction.getId(),
                items,
                transaction.getSubtotal(),
                transaction.getTax(),
                transaction.getTotal(),
                transaction.getCurrency(),
                transaction.getCashier().getId(),
                transaction.getCashier().getName(),
                transaction.getStatus(),
                transaction.getCreatedAt());
    }

    private record ValidatedLine(Product product, Warehouse warehouse, BigDecimal quantity, BigDecimal lineTotal) {
        TransactionLineItem toLineItem() {
            return new TransactionLineItem(
                    product.getId(),
                    product.getName(),
                    product.getSku(),
                    quantity,
                    product.getPrice(),
                    warehouse.getId());
        }
    }
}
