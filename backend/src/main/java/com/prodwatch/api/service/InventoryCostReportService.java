package com.prodwatch.api.service;

import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import com.prodwatch.api.dto.reports.InventoryCostReport.*;
import com.prodwatch.api.entity.AppRole;
import com.prodwatch.api.error.BusinessRuleException;
import com.prodwatch.api.error.ResourceNotFoundException;
import com.prodwatch.api.repository.WarehouseRepository;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.security.RoleChecker;
import com.prodwatch.api.security.TenantContext;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class InventoryCostReportService {
    private static final int PAGE_SIZE = 50;
    private static final String FILTER = """
            where l.ecosystem_id = :tenant
              and (cast(:site as uuid) is null or l.warehouse_id = :site)
              and (:wide or exists (select 1 from warehouse_assignments a where a.ecosystem_id = l.ecosystem_id
                    and a.warehouse_id = l.warehouse_id and a.user_id = :actor))
            """;

    private final NamedParameterJdbcTemplate jdbc;
    private final WarehouseAccess access;
    private final WarehouseRepository warehouses;

    public InventoryCostReportService(NamedParameterJdbcTemplate jdbc, WarehouseAccess access,
            WarehouseRepository warehouses) {
        this.jdbc = jdbc;
        this.access = access;
        this.warehouses = warehouses;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Stock stock(UUID warehouse, int page, CurrentUser user) {
        requireReportReader(user);
        UUID tenant = TenantContext.requireEcosystemId(user);
        if (page < 0) throw new BusinessRuleException("Invalid page", "VALIDATION_FAILED");
        var scope = access.forUser(user);
        if (warehouse != null) {
            scope.require(warehouse);
            if (!warehouses.existsByIdAndEcosystem_Id(warehouse, tenant)) {
                throw new ResourceNotFoundException("Warehouse not found");
            }
        }
        var args = new org.springframework.jdbc.core.namedparam.MapSqlParameterSource()
                .addValue("tenant", tenant).addValue("site", warehouse).addValue("wide", scope.workspaceWide())
                .addValue("actor", user.getUserId()).addValue("offset", (long) PAGE_SIZE * page);
        var totals = jdbc.query("""
                select l.currency, sum(l.amount) as amount, count(distinct (l.warehouse_id, l.product_id)) as rows
                from inventory_cost_layers l
                """ + FILTER + " group by l.currency order by l.currency nulls last", args, (rs, i) ->
                new StockTotal(rs.getString("currency"), rs.getBigDecimal("amount"), rs.getLong("rows")));
        long unknown = totals.stream().filter(total -> total.currency() == null).mapToLong(StockTotal::rows).sum();
        var rows = jdbc.query("""
                with page as materialized (
                    select l.product_id, l.warehouse_id from inventory_cost_layers l
                """ + FILTER + """
                    group by l.warehouse_id, l.product_id order by l.warehouse_id, l.product_id limit 51 offset :offset
                )
                select l.warehouse_id, w.name as warehouse_name, l.product_id, p.name as product_name,
                    p.sku, p.base_unit, l.currency, sum(l.quantity) as quantity, sum(l.amount) as amount
                from page
                join inventory_cost_layers l on l.warehouse_id = page.warehouse_id and l.product_id = page.product_id
                join products p on p.id = l.product_id and p.ecosystem_id = l.ecosystem_id
                join warehouses w on w.id = l.warehouse_id and w.ecosystem_id = l.ecosystem_id
                where l.ecosystem_id = :tenant
                group by l.warehouse_id, w.name, l.product_id, p.name, p.sku, p.base_unit, l.currency
                order by l.warehouse_id, l.product_id, l.currency nulls last
                """, args, rs -> {
                    Map<StockKey, StockAmounts> values = new LinkedHashMap<>();
                    while (rs.next()) {
                        var key = new StockKey(rs.getObject("warehouse_id", UUID.class), rs.getString("warehouse_name"),
                                rs.getObject("product_id", UUID.class), rs.getString("product_name"), rs.getString("sku"),
                                rs.getString("base_unit"));
                        values.computeIfAbsent(key, ignored -> new StockAmounts()).add(rs);
                    }
                    return values.entrySet().stream().map(entry -> entry.getValue().row(entry.getKey())).toList();
                });
        return new Stock(methodStatus(tenant), unknown, totals.stream().filter(total -> total.currency() != null)
                .map(total -> new Money(total.currency(), decimal(total.amount()))).toList(),
                rows.stream().limit(PAGE_SIZE).toList(), rows.size() > PAGE_SIZE);
    }

    @Transactional
    public MethodStatus configure(Method method, CurrentUser user) {
        RoleChecker.requireRole(user, AppRole.admin);
        UUID tenant = TenantContext.requireEcosystemId(user);
        Map<String, UUID> args = Map.of("tenant", tenant);
        jdbc.query("""
                select pg_advisory_xact_lock(hashtextextended('inventory-cost:' || cast(:tenant as text), 0))
                """, args, rs -> {});
        MethodStatus current = methodStatus(tenant);
        if (current.method() == method) return current;
        if (current.locked()) throw new BusinessRuleException("The workspace already has booked inventory costs",
                "INVENTORY_COST_METHOD_LOCKED");
        jdbc.update("""
                insert into inventory_cost_methods (ecosystem_id, method) values (:tenant, :method)
                on conflict (ecosystem_id) do update set method = excluded.method
                """, Map.of("tenant", tenant, "method", method.name()));
        return new MethodStatus(method, false);
    }

    static void requireReportReader(CurrentUser user) {
        RoleChecker.requireRole(user, AppRole.admin, AppRole.warehouse_manager, AppRole.inspector);
    }

    static String decimal(BigDecimal value) {
        return value.stripTrailingZeros().toPlainString();
    }

    private MethodStatus methodStatus(UUID tenant) {
        return jdbc.queryForObject("""
                select coalesce((select method from inventory_cost_methods where ecosystem_id = :tenant),
                    'WEIGHTED_AVERAGE') as method,
                    exists (select 1 from inventory_cost_bookings where ecosystem_id = :tenant) as locked
                """, Map.of("tenant", tenant),
                (rs, row) -> new MethodStatus(Method.valueOf(rs.getString("method")), rs.getBoolean("locked")));
    }

    private record StockKey(UUID warehouse, String warehouseName, UUID product, String productName, String sku,
            String baseUnit) {}
    private record StockTotal(String currency, BigDecimal amount, long rows) {}

    private static final class StockAmounts {
        BigDecimal quantity = BigDecimal.ZERO;
        BigDecimal unknown = BigDecimal.ZERO;
        final List<Money> known = new ArrayList<>();

        void add(ResultSet rs) throws SQLException {
            var count = rs.getBigDecimal("quantity");
            quantity = quantity.add(count);
            String currency = rs.getString("currency");
            if (currency == null) unknown = unknown.add(count);
            else known.add(new Money(currency, decimal(rs.getBigDecimal("amount"))));
        }

        StockRow row(StockKey key) {
            return new StockRow(key.warehouse(), key.warehouseName(), key.product(), key.productName(), key.sku(),
                    key.baseUnit(), decimal(quantity), decimal(unknown), List.copyOf(known));
        }
    }
}
