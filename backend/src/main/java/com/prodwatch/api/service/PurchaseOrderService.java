package com.prodwatch.api.service;

import java.math.BigDecimal;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import java.util.function.Supplier;

import com.prodwatch.api.dto.PageResponse;
import com.prodwatch.api.dto.purchasing.PurchaseOrder;
import com.prodwatch.api.dto.purchasing.PurchaseOrder.*;
import com.prodwatch.api.entity.AppRole;
import com.prodwatch.api.error.BusinessRuleException;
import com.prodwatch.api.error.ResourceNotFoundException;
import com.prodwatch.api.repository.CatalogAllocationLock;
import com.prodwatch.api.repository.ProductRepository;
import com.prodwatch.api.repository.PurchaseOrderRepository;
import com.prodwatch.api.repository.WarehouseRepository;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.security.RoleChecker;
import com.prodwatch.api.security.TenantContext;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class PurchaseOrderService {
    private final PurchaseOrderRepository orders;
    private final ProductRepository products;
    private final WarehouseRepository warehouses;
    private final WarehouseAccess access;
    private final PostingOperations operations;
    private final CatalogAllocationLock catalogLock;

    public PurchaseOrderService(PurchaseOrderRepository orders, ProductRepository products,
            WarehouseRepository warehouses, WarehouseAccess access, PostingOperations operations,
            CatalogAllocationLock catalogLock) {
        this.orders = orders;
        this.products = products;
        this.warehouses = warehouses;
        this.access = access;
        this.operations = operations;
        this.catalogLock = catalogLock;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public PageResponse<Suggestion> suggestions(UUID site, int page, int size, CurrentUser user) {
        UUID tenant = readScope(site, user);
        requirePage(page, size);
        return orders.suggestions(tenant, site, page, size);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public PageResponse<Summary> list(UUID site, int page, int size, CurrentUser user) {
        UUID tenant = readScope(site, user);
        requirePage(page, size);
        return orders.orders(tenant, site, page, size);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public PurchaseOrder get(UUID site, UUID id, CurrentUser user) {
        UUID tenant = readScope(site, user);
        return detail(tenant, requireOrder(tenant, site, id, false));
    }

    @Transactional
    public PurchaseOrder create(UUID site, UUID key, CreateDraft input, CurrentUser user) {
        UUID tenant = writeScope(site, user);
        return runOnce(site, key, "purchase-order-create", null, input, user, () -> {
            List<Line> lines = validateLines(tenant, site, input.supplierId(), input.lines());
            UUID id = UUID.randomUUID();
            orders.create(tenant, site, input.supplierId(), id);
            orders.replaceLines(tenant, id, lines);
            orders.recordStatus(tenant, id, 0, Status.DRAFT, user.getUserId());
            return detail(tenant, requireOrder(tenant, site, id, false));
        });
    }

    @Transactional
    public PurchaseOrder edit(UUID site, UUID id, UUID key, EditDraft input, CurrentUser user) {
        UUID tenant = writeScope(site, user);
        return runOnce(site, key, "purchase-order-edit", id, input, user, () -> {
            Summary order = requireCurrent(tenant, site, id, input.version());
            if (order.status() != Status.DRAFT) throw invalidStatus();
            orders.replaceLines(tenant, id, validateLines(tenant, site, order.supplierId(), input.lines()));
            orders.update(tenant, id, Status.DRAFT);
            return detail(tenant, requireOrder(tenant, site, id, false));
        });
    }

    @Transactional
    public PurchaseOrder changeStatus(UUID site, UUID id, UUID key, ChangeStatus input, CurrentUser user) {
        UUID tenant = writeScope(site, user);
        return runOnce(site, key, "purchase-order-status", id, input, user, () -> {
            Summary order = requireCurrent(tenant, site, id, input.version());
            Status next = input.status();
            boolean allowed = switch (next) {
                case DRAFT -> false;
                case ORDERED -> order.status() == Status.DRAFT;
                case CLOSED -> order.status() == Status.ORDERED;
                case CANCELLED -> order.status() == Status.DRAFT || order.status() == Status.ORDERED;
            };
            if (!allowed) throw invalidStatus();
            if (next == Status.ORDERED) {
                // Resolve exact references and current product units again at confirmation.
                List<DraftLine> requested = orders.lines(tenant, order).stream()
                        .map(line -> new DraftLine(line.productId(), line.partNumber(), line.requestedQty())).toList();
                orders.replaceLines(tenant, id, validateLines(tenant, site, order.supplierId(), requested));
            }
            orders.update(tenant, id, next);
            orders.recordStatus(tenant, id, order.version() + 1, next, user.getUserId());
            return detail(tenant, requireOrder(tenant, site, id, false));
        });
    }

    private record Operation(UUID site, UUID order, Object input) {}

    private PurchaseOrder runOnce(UUID site, UUID key, String kind, UUID id, Object input, CurrentUser user,
            Supplier<PurchaseOrder> action) {
        return operations.execute(key, kind, new Operation(site, id, input), user, PurchaseOrder.class,
                saved -> requireWarehouse(saved.order().warehouseId(), user), action);
    }

    private List<Line> validateLines(UUID tenant, UUID site, UUID supplier, List<DraftLine> lines) {
        if (lines.stream().map(DraftLine::productId).distinct().count() != lines.size()) {
            throw new BusinessRuleException("A product can appear only once on an order", "PURCHASE_ORDER_DUPLICATE_PRODUCT");
        }
        // Supplier archive and reference replacement use the same workspace lock.
        catalogLock.acquire(tenant);
        return lines.stream().sorted(Comparator.comparing(DraftLine::productId)).map(line -> {
            var product = products.findForUpdateByIdAndEcosystem_Id(line.productId(), tenant)
                    .orElseThrow(PurchaseOrderService::invalidReference);
            if (line.partNumber().indexOf(0) >= 0
                    || !orders.activeReferenceExists(tenant, site, supplier, line.productId(), line.partNumber())) {
                throw invalidReference();
            }
            BigDecimal quantity = StockQuantity.validate(product, line.quantity());
            return new Line(UUID.randomUUID(), line.productId(), product.getName(), product.getSku(),
                    line.partNumber(), product.getBaseUnit(), product.getQuantityPrecision(), quantity,
                    BigDecimal.ZERO, BigDecimal.ZERO, BigDecimal.ZERO);
        }).toList();
    }

    private PurchaseOrder detail(UUID tenant, Summary order) {
        return new PurchaseOrder(order, orders.lines(tenant, order), orders.history(tenant, order.id()));
    }

    private Summary requireCurrent(UUID tenant, UUID site, UUID id, int version) {
        Summary order = requireOrder(tenant, site, id, true);
        if (order.version() != version) {
            throw new BusinessRuleException("Reload the order before changing it", "PURCHASE_ORDER_STALE");
        }
        return order;
    }

    private Summary requireOrder(UUID tenant, UUID site, UUID id, boolean lock) {
        return orders.find(tenant, site, id, lock)
                .orElseThrow(() -> new ResourceNotFoundException("Purchase order not found"));
    }

    private UUID readScope(UUID site, CurrentUser user) {
        RoleChecker.requireRole(user, AppRole.admin, AppRole.warehouse_manager,
                AppRole.warehouse_worker, AppRole.inspector);
        return requireWarehouse(site, user);
    }

    private UUID writeScope(UUID site, CurrentUser user) {
        RoleChecker.requireRole(user, AppRole.admin, AppRole.warehouse_manager, AppRole.warehouse_worker);
        return requireWarehouse(site, user);
    }

    private UUID requireWarehouse(UUID site, CurrentUser user) {
        UUID tenant = TenantContext.requireEcosystemId(user);
        access.forUser(user).require(site);
        if (!warehouses.existsByIdAndEcosystem_Id(site, tenant)) {
            throw new ResourceNotFoundException("Warehouse not found");
        }
        return tenant;
    }

    private static BusinessRuleException invalidStatus() {
        return new BusinessRuleException("This purchase order cannot change to the requested status", "PURCHASE_ORDER_STATUS");
    }

    private static void requirePage(int page, int size) {
        if (page < 0 || size < 1 || size > 100) {
            throw new BusinessRuleException("Invalid pagination", "VALIDATION_FAILED");
        }
    }

    private static BusinessRuleException invalidReference() {
        return new BusinessRuleException("An active supplier part reference is required at the selected warehouse",
                "PURCHASE_ORDER_REFERENCE");
    }
}
