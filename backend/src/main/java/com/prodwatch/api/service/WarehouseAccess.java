package com.prodwatch.api.service;

import java.math.BigDecimal;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import com.prodwatch.api.entity.AppRole;
import com.prodwatch.api.error.ResourceNotFoundException;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.security.TenantContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
public class WarehouseAccess {
    private final JdbcTemplate jdbc;

    public WarehouseAccess(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public Scope forUser(CurrentUser user) {
        UUID tenant = TenantContext.requireEcosystemId(user);
        if (user.getRole() == AppRole.admin) return new Scope(true, Set.of());
        List<UUID> sites = jdbc.queryForList(
                "select warehouse_id from warehouse_assignments where ecosystem_id = ? and user_id = ?",
                UUID.class, tenant, user.getUserId());
        return new Scope(false, Set.copyOf(sites));
    }

    public Map<UUID, Map<UUID, BigDecimal>> balances(CurrentUser user, UUID product) {
        return balancesForProducts(user, product == null ? null : List.of(product));
    }

    public Map<UUID, Map<UUID, BigDecimal>> balancesForProducts(CurrentUser user, List<UUID> products) {
        Map<UUID, Map<UUID, BigDecimal>> result = new HashMap<>();
        String sql = """
                select product_id, warehouse_id, quantity from inventory_balances b where b.ecosystem_id = ?
                and (? or exists (select 1 from warehouse_assignments a where a.ecosystem_id = b.ecosystem_id
                    and a.warehouse_id = b.warehouse_id and a.user_id = ?))
                """;
        var args = new java.util.ArrayList<Object>();
        args.add(TenantContext.requireEcosystemId(user));
        args.add(user.getRole() == AppRole.admin);
        args.add(user.getUserId());
        if (products != null) {
            if (products.isEmpty()) return result;
            sql += " and b.product_id in (" + String.join(",", Collections.nCopies(products.size(), "?")) + ")";
            args.addAll(products);
        }
        jdbc.query(sql, rs -> {
            result.computeIfAbsent(rs.getObject("product_id", UUID.class), ignored -> new HashMap<>())
                    .put(rs.getObject("warehouse_id", UUID.class), rs.getBigDecimal("quantity"));
        }, args.toArray());
        return result;
    }

    public boolean canReadAudit(CurrentUser user, UUID id) {
        return !jdbc.queryForList("""
                select s.audit_id from audit_warehouse_sites s
                left join warehouse_assignments a on a.ecosystem_id = s.ecosystem_id
                    and a.warehouse_id = s.warehouse_id and a.user_id = ?
                where s.ecosystem_id = ? and s.audit_id = ? group by s.audit_id having count(a.warehouse_id) = count(*)
                """, UUID.class, user.getUserId(), TenantContext.requireEcosystemId(user), id).isEmpty();
    }

    public record Scope(boolean workspaceWide, Set<UUID> sites) {
        public boolean allows(UUID site) {
            return workspaceWide || (site != null && sites.contains(site));
        }

        public void require(UUID site) {
            if (!allows(site)) throw new ResourceNotFoundException("Warehouse not found");
        }

        public boolean allowsMovement(UUID from, UUID to) {
            return (from != null || to != null) && (from == null || allows(from)) && (to == null || allows(to));
        }
    }
}
