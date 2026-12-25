package com.prodwatch.api.service;

import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import com.prodwatch.api.dto.user.WarehouseAssignments;
import com.prodwatch.api.entity.AppRole;
import com.prodwatch.api.error.BusinessRuleException;
import com.prodwatch.api.error.ResourceNotFoundException;
import com.prodwatch.api.error.WarehouseAssignmentConflictException;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.security.RoleChecker;
import com.prodwatch.api.security.TenantContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class WarehouseAssignmentService {
    private final JdbcTemplate jdbc;
    private final NamedParameterJdbcTemplate named;
    private final AuditService audit;

    public WarehouseAssignmentService(JdbcTemplate jdbc, NamedParameterJdbcTemplate named, AuditService audit) {
        this.jdbc = jdbc;
        this.named = named;
        this.audit = audit;
    }

    @Transactional(readOnly = true)
    public WarehouseAssignments get(UUID target, CurrentUser actor) {
        RoleChecker.requireAdmin(actor);
        UUID tenant = TenantContext.requireEcosystemId(actor);
        return read(tenant, target, false);
    }

    @Transactional
    public WarehouseAssignments replace(UUID target, WarehouseAssignments.Update update, CurrentUser actor) {
        RoleChecker.requireAdmin(actor);
        UUID tenant = TenantContext.requireEcosystemId(actor);
        WarehouseAssignments current = read(tenant, target, true);
        if (current.workspaceWide()) {
            throw new BusinessRuleException("Administrators have workspace-wide access", "ADMIN_WORKSPACE_ACCESS");
        }
        Set<UUID> old = Set.copyOf(current.warehouseIds());
        Set<UUID> desired = update.warehouseIds();
        if (old.equals(desired)) return current;
        if (!old.equals(update.expectedWarehouseIds())) throw new WarehouseAssignmentConflictException();
        if (!desired.isEmpty()) {
            List<UUID> valid = named.queryForList("""
                    select id from warehouses where ecosystem_id = :tenant and id in (:ids) order by id for update
                    """, Map.of("tenant", tenant, "ids", desired), UUID.class);
            if (valid.size() != desired.size()) throw new ResourceNotFoundException("Warehouse not found");
        }
        jdbc.update("delete from warehouse_assignments where ecosystem_id = ? and user_id = ?", tenant, target);
        jdbc.batchUpdate("insert into warehouse_assignments (ecosystem_id, user_id, warehouse_id) values (?, ?, ?)",
                desired.stream().map(site -> new Object[] {tenant, target, site}).toList());
        audit.log(actor.getUserId(), "WAREHOUSE_ASSIGNMENTS_UPDATED", "user", target, Integer.toString(desired.size()));
        return new WarehouseAssignments(false, desired.stream().sorted().toList());
    }

    private WarehouseAssignments read(UUID tenant, UUID target, boolean lock) {
        String query = """
                select r.role from profiles p join user_roles r on r.user_id = p.id
                where p.ecosystem_id = ? and p.id = ?
                """;
        List<String> roles = jdbc.queryForList(lock ? query + " for update" : query, String.class, tenant, target);
        if (roles.isEmpty()) throw new ResourceNotFoundException("User not found");
        if (roles.contains(AppRole.admin.name())) return new WarehouseAssignments(true, List.of());
        List<UUID> sites = jdbc.queryForList("""
                select warehouse_id from warehouse_assignments where ecosystem_id = ? and user_id = ?
                order by warehouse_id
                """, UUID.class, tenant, target);
        return new WarehouseAssignments(false, sites);
    }
}
