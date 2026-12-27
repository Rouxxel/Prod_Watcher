package com.prodwatch.api.service;

import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Objects;
import java.util.UUID;

import com.prodwatch.api.dto.PageResponse;
import com.prodwatch.api.dto.counts.PhysicalCount;
import com.prodwatch.api.dto.counts.PhysicalCount.*;
import com.prodwatch.api.entity.AppRole;
import com.prodwatch.api.error.BusinessRuleException;
import com.prodwatch.api.error.ResourceNotFoundException;
import com.prodwatch.api.error.StockCountConflictException;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.security.RoleChecker;
import com.prodwatch.api.security.TenantContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class StockCountService {
    private static final String COUNTS = """
            select c.*, p.sku, p.name as product_name, p.base_unit, p.quantity_precision, w.name as warehouse_name,
                   starter.name as started_name, finisher.name as finished_name
            from stock_counts c join products p on p.id = c.product_id join warehouses w on w.id = c.warehouse_id
            join profiles starter on starter.id = c.started_by left join profiles finisher on finisher.id = c.finished_by
            where c.ecosystem_id = ?
            """;
    private static final String AT_LOCATION = """
            from stock_movements m where m.ecosystem_id = ? and m.product_id = ?
            and (m.from_warehouse_id = ? or m.to_warehouse_id = ?)
            """;
    private final WarehouseAccess access;
    private final JdbcTemplate jdbc;
    private final InventoryBalanceService balances;
    private final AuditService audit;

    public StockCountService(WarehouseAccess access, JdbcTemplate jdbc, InventoryBalanceService balances, AuditService audit) {
        this.access = access;
        this.jdbc = jdbc;
        this.balances = balances;
        this.audit = audit;
    }

    @Transactional
    public Detail start(Start body, CurrentUser user) {
        UUID tenant = writeTenant(user);
        access.forUser(user).require(body.warehouseId());
        lockProduct(tenant, body.productId());
        if (jdbc.queryForList("select id from warehouses where ecosystem_id = ? and id = ?", UUID.class,
                tenant, body.warehouseId()).isEmpty()) throw missing();
        Snapshot initial = snapshot(tenant, body.productId(), body.warehouseId());
        UUID id = UUID.randomUUID();
        jdbc.update("""
                insert into stock_counts (id, ecosystem_id, product_id, warehouse_id, started_by,
                                          baseline_quantity, baseline_cutoff) values (?, ?, ?, ?, ?, ?, ?)
                """, id, tenant, body.productId(), body.warehouseId(), user.getUserId(), initial.quantity(), initial.cutoff());
        return new Detail(find(tenant, id), initial);
    }

    @Transactional(readOnly = true)
    public PageResponse<PhysicalCount> list(int page, int size, CurrentUser user) {
        UUID tenant = readTenant(user);
        long skip = offset(page, size);
        String filter = " and (? or c.warehouse_id in (select warehouse_id from warehouse_assignments where ecosystem_id = c.ecosystem_id and user_id = ?))";
        boolean wide = access.forUser(user).workspaceWide();
        long total = jdbc.queryForObject("select count(*) from stock_counts c where c.ecosystem_id = ?" + filter,
                Long.class, tenant, wide, user.getUserId());
        var rows = jdbc.query(COUNTS + filter + " order by c.started_at desc, c.id limit ? offset ?",
                (rs, i) -> count(rs), tenant, wide, user.getUserId(), size, skip);
        return new PageResponse<>(rows, page, size, total);
    }

    @Transactional
    public Detail get(UUID id, CurrentUser user) {
        UUID tenant = readTenant(user);
        PhysicalCount count = find(tenant, id);
        access.forUser(user).require(count.warehouseId());
        if (count.finishedAt() != null) return completed(count);
        // Concurrent receipts can commit out of allocation order. Wait for earlier positions before
        // handing out a review cutoff, or a later finalize might miss an in-flight receipt.
        lockProduct(tenant, count.productId());
        count = find(tenant, id);
        return count.finishedAt() == null
                ? new Detail(count, snapshot(tenant, count.productId(), count.warehouseId())) : completed(count);
    }

    @Transactional(readOnly = true)
    public PageResponse<Activity> movements(UUID id, int page, int size, CurrentUser user) {
        UUID tenant = readTenant(user);
        long skip = offset(page, size);
        PhysicalCount count = find(tenant, id);
        access.forUser(user).require(count.warehouseId());
        long end = count.reviewedCutoff() == null ? Long.MAX_VALUE : count.reviewedCutoff();
        String period = AT_LOCATION + " and m.ledger_position > ? and m.ledger_position <= ?";
        Object[] parameters = {tenant, count.productId(), count.warehouseId(), count.warehouseId(), count.baselineCutoff(), end};
        long total = jdbc.queryForObject("select count(*) " + period, Long.class, parameters);
        var data = jdbc.query("""
                select m.id, m.ledger_position, m.type, m.qty, m.to_warehouse_id, m.created_at, m.user_id,
                       (select name from profiles where id = m.user_id) as user_name
                """ + period + " order by m.ledger_position limit ? offset ?", (rs, row) -> {
                    BigDecimal qty = rs.getBigDecimal("qty");
                    if (!count.warehouseId().equals(rs.getObject("to_warehouse_id", UUID.class))) qty = qty.negate();
                    return new Activity(rs.getObject("id", UUID.class), rs.getLong("ledger_position"),
                            rs.getString("type"), qty, instant(rs, "created_at"), rs.getObject("user_id", UUID.class),
                            rs.getString("user_name"));
                }, tenant, count.productId(), count.warehouseId(), count.warehouseId(), count.baselineCutoff(), end, size, skip);
        return new PageResponse<>(data, page, size, total);
    }

    @Transactional
    public Detail finish(UUID id, Finish body, CurrentUser user) {
        UUID tenant = writeTenant(user);
        PhysicalCount opened = find(tenant, id);
        access.forUser(user).require(opened.warehouseId());
        lockProduct(tenant, opened.productId());
        PhysicalCount count = find(tenant, id);
        access.forUser(user).require(count.warehouseId());
        String reason = body.reason().strip();
        if (count.finishedAt() != null) {
            if (Objects.equals(body.reviewedCutoff(), count.reviewedCutoff())
                    && body.countedQuantity().compareTo(count.countedQuantity()) == 0 && reason.equals(count.reason())) {
                return completed(count);
            }
            throw new StockCountConflictException("Count already finalized", "COUNT_ALREADY_FINALIZED");
        }
        Snapshot current = snapshot(tenant, count.productId(), count.warehouseId());
        if (body.reviewedCutoff() != current.cutoff()) {
            throw new StockCountConflictException("Review intervening movements and recount", "STALE_STOCK_COUNT");
        }
        BigDecimal counted = body.countedQuantity();
        BigDecimal delta = counted.subtract(current.quantity());
        if (counted.signum() < 0 || counted.stripTrailingZeros().scale() > count.quantityPrecision()
                || delta.abs().compareTo(BigDecimal.TEN.pow(10)) >= 0) {
            throw new BusinessRuleException("Count is outside the supported quantity range", "INVALID_QUANTITY");
        }
        UUID movement = null;
        if (delta.signum() != 0) {
            movement = UUID.randomUUID();
            jdbc.update("""
                    insert into stock_movements (id, ecosystem_id, product_id, qty, from_warehouse_id,
                        to_warehouse_id, user_id, type, note) values (?, ?, ?, ?, ?, ?, ?, 'ADJUSTMENT', ?)
                    """, movement, tenant, count.productId(), delta.abs(), delta.signum() < 0 ? count.warehouseId() : null,
                    delta.signum() > 0 ? count.warehouseId() : null, user.getUserId(), reason);
            balances.evictStockDisplay(tenant, count.productId(), count.warehouseId());
        }
        jdbc.update("""
                update stock_counts set finished_at = CURRENT_TIMESTAMP, finished_by = ?, reviewed_cutoff = ?,
                       expected_quantity = ?, counted_quantity = ?, reason = ?, adjustment_id = ?
                where ecosystem_id = ? and id = ?
                """, user.getUserId(), current.cutoff(), current.quantity(), counted, reason, movement, tenant, id);
        audit.logAt(user.getUserId(), "STOCK_COUNT_FINALIZED", "stock_count", id, reason, count.warehouseId());
        return completed(find(tenant, id));
    }

    private void lockProduct(UUID tenant, UUID product) {
        if (jdbc.queryForList("select id from products where ecosystem_id = ? and id = ? for update",
                UUID.class, tenant, product).isEmpty()) throw missing();
    }

    private Snapshot snapshot(UUID tenant, UUID product, UUID site) {
        return jdbc.queryForObject("""
                select coalesce(sum(case when m.to_warehouse_id = ? then m.qty else -m.qty end), 0),
                       coalesce(max(m.ledger_position), 0)
                """ + AT_LOCATION, (rs, i) -> new Snapshot(rs.getBigDecimal(1), rs.getLong(2)),
                site, tenant, product, site, site);
    }

    private PhysicalCount find(UUID tenant, UUID id) {
        return jdbc.query(COUNTS + " and c.id = ?", (rs, i) -> count(rs), tenant, id)
                .stream().findFirst().orElseThrow(StockCountService::missing);
    }

    private static ResourceNotFoundException missing() {
        return new ResourceNotFoundException("Count, product or warehouse not found");
    }

    private static Detail completed(PhysicalCount c) {
        return new Detail(c, new Snapshot(c.expectedQuantity(), c.reviewedCutoff()));
    }

    private static long offset(int page, int size) {
        if (page < 0 || size < 1 || size > 100) throw new BusinessRuleException("Invalid page or size",
                "INVENTORY_PAGE_INVALID");
        return (long) page * size;
    }

    private static UUID readTenant(CurrentUser user) {
        RoleChecker.requireRole(user, AppRole.admin, AppRole.warehouse_manager, AppRole.warehouse_worker, AppRole.inspector);
        return TenantContext.requireEcosystemId(user);
    }

    private static UUID writeTenant(CurrentUser user) {
        RoleChecker.requireRole(user, AppRole.admin, AppRole.warehouse_manager, AppRole.warehouse_worker);
        return TenantContext.requireEcosystemId(user);
    }

    private static Instant instant(ResultSet rs, String column) throws SQLException {
        Timestamp value = rs.getTimestamp(column);
        return value == null ? null : value.toInstant();
    }

    private static PhysicalCount count(ResultSet rs) throws SQLException {
        return new PhysicalCount(rs.getObject("id", UUID.class), rs.getObject("product_id", UUID.class),
                rs.getString("sku"), rs.getString("product_name"), rs.getString("base_unit"), rs.getInt("quantity_precision"),
                rs.getObject("warehouse_id", UUID.class), rs.getString("warehouse_name"), rs.getObject("started_by", UUID.class),
                rs.getString("started_name"), instant(rs, "started_at"), rs.getBigDecimal("baseline_quantity"),
                rs.getLong("baseline_cutoff"), rs.getObject("finished_by", UUID.class), rs.getString("finished_name"),
                instant(rs, "finished_at"), rs.getObject("reviewed_cutoff", Long.class), rs.getBigDecimal("expected_quantity"),
                rs.getBigDecimal("counted_quantity"), rs.getString("reason"), rs.getObject("adjustment_id", UUID.class));
    }
}
