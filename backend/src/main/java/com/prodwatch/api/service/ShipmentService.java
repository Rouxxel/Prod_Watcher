package com.prodwatch.api.service;

import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import com.prodwatch.api.dto.movement.StockMovementCreate;
import com.prodwatch.api.dto.shipments.Shipment;
import com.prodwatch.api.dto.shipments.Shipment.*;
import com.prodwatch.api.entity.AppRole;
import com.prodwatch.api.entity.StockMovementType;
import com.prodwatch.api.error.BusinessRuleException;
import com.prodwatch.api.error.ResourceNotFoundException;
import com.prodwatch.api.repository.ProductRepository;
import com.prodwatch.api.repository.InventoryCostPosting.Inbound;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.security.RoleChecker;
import com.prodwatch.api.security.TenantContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ShipmentService {
    private static final String SUMMARY = """
            select s.id, m.product_id, p.name as product_name, m.from_warehouse_id, src.name as source_name,
                   s.to_warehouse_id, dest.name as destination_name, m.qty, m.created_at,
                   coalesce(sum(case when r.kind = 'RECEIPT' then r.qty else 0 end), 0) as received,
                   coalesce(sum(case when r.kind = 'LOSS' then r.qty else 0 end), 0) as lost
            from shipments s join stock_movements m on m.id = s.id and m.ecosystem_id = s.ecosystem_id
            join products p on p.id = m.product_id
            join warehouses src on src.id = m.from_warehouse_id
            join warehouses dest on dest.id = s.to_warehouse_id
            left join shipment_resolutions r on r.shipment_id = s.id
            where s.ecosystem_id = ?
            """;
    private static final String GROUP = """
             group by s.id, m.product_id, p.name, m.from_warehouse_id, src.name, s.to_warehouse_id, dest.name,
                      m.qty, m.created_at order by m.created_at desc, s.id
            """;
    private final JdbcTemplate jdbc;
    private final PostingOperations posting;
    private final WarehouseAccess access;
    private final StockMovementService movements;
    private final ProductRepository products;

    public ShipmentService(JdbcTemplate jdbc, PostingOperations posting, WarehouseAccess access,
            StockMovementService movements, ProductRepository products) {
        this.jdbc = jdbc;
        this.posting = posting;
        this.access = access;
        this.movements = movements;
        this.products = products;
    }

    @Transactional(readOnly = true)
    public List<Destination> destinations(UUID from, CurrentUser user) {
        requireOperator(user);
        UUID tenant = TenantContext.requireEcosystemId(user);
        access.forUser(user).require(from);
        requireSite(tenant, from);
        return jdbc.query("select id, name from warehouses where ecosystem_id = ? and id <> ? order by name, id",
                (rs, i) -> new Destination(rs.getObject("id", UUID.class), rs.getString("name")), tenant, from);
    }

    @Transactional(readOnly = true)
    public List<Shipment> list(UUID warehouse, CurrentUser user) {
        requireReader(user);
        var scope = access.forUser(user);
        var args = new ArrayList<Object>();
        args.add(TenantContext.requireEcosystemId(user));
        String sql = SUMMARY;
        if (warehouse != null) {
            scope.require(warehouse);
            sql += " and (m.from_warehouse_id = ? or s.to_warehouse_id = ?)";
            args.add(warehouse);
            args.add(warehouse);
        }
        if (!scope.workspaceWide()) {
            sql += """
                     and exists (select 1 from warehouse_assignments a where a.ecosystem_id = s.ecosystem_id
                       and a.user_id = ? and a.warehouse_id in (m.from_warehouse_id, s.to_warehouse_id))
                    """;
            args.add(user.getUserId());
        }
        return jdbc.query(sql + GROUP, this::mapShipment, args.toArray());
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Detail get(UUID id, CurrentUser user) {
        requireReader(user);
        var shipment = summary(TenantContext.requireEcosystemId(user), id);
        var scope = access.forUser(user);
        if (!scope.allows(shipment.fromWarehouseId()) && !scope.allows(shipment.toWarehouseId())) throw missing();
        return detail(shipment);
    }

    @Transactional
    public Detail dispatch(UUID key, Dispatch input, CurrentUser user) {
        requireOperator(user);
        UUID tenant = TenantContext.requireEcosystemId(user);
        var scope = access.forUser(user);
        scope.require(input.fromWarehouseId());
        return posting.execute(key, "shipment-dispatch", input, user, Detail.class,
                saved -> scope.require(saved.shipment().fromWarehouseId()), () -> {
            if (input.fromWarehouseId().equals(input.toWarehouseId())) {
                throw new BusinessRuleException("Shipment warehouses must differ", "SHIPMENT_SAME_WAREHOUSE");
            }
            requireSite(tenant, input.toWarehouseId());
            var withdrawal = movements.create(new StockMovementCreate(StockMovementType.OUT, input.productId(),
                    input.qty(), input.fromWarehouseId(), null, null, "Warehouse shipment", clean(input.reason())), user);
            jdbc.update("insert into shipments (id, ecosystem_id, to_warehouse_id) values (?, ?, ?)",
                    withdrawal.id(), tenant, input.toWarehouseId());
            return detail(summary(tenant, withdrawal.id()));
        });
    }

    private record ResolutionRequest(UUID shipmentId, Resolution resolution) {}

    @Transactional
    public Detail resolve(UUID id, UUID key, Resolution input, EventType kind, CurrentUser user) {
        requireOperator(user);
        UUID tenant = TenantContext.requireEcosystemId(user);
        var scope = access.forUser(user);
        return posting.execute(key, kind == EventType.LOSS ? "shipment-loss" : "shipment-receipt",
                new ResolutionRequest(id, input), user, Detail.class,
                saved -> scope.require(saved.shipment().toWarehouseId()), () -> {
            // Lock in a separate statement so the aggregate sees all previously committed receipts.
            var destinations = jdbc.queryForList(
                    "select to_warehouse_id from shipments where ecosystem_id = ? and id = ? for update",
                    UUID.class, tenant, id);
            if (destinations.isEmpty()) throw missing();
            scope.require(destinations.get(0));
            var shipment = summary(tenant, id);
            var product = products.findByIdAndEcosystem_Id(shipment.productId(), tenant)
                    .orElseThrow(() -> new ResourceNotFoundException("Product not found"));
            BigDecimal qty = StockQuantity.validate(product, input.qty());
            if (qty.compareTo(shipment.inTransitQty()) > 0) {
                throw new BusinessRuleException("Quantity exceeds stock in transit", "SHIPMENT_QUANTITY_EXCEEDED");
            }
            String reason = clean(input.reason());
            if (reason == null && (kind == EventType.LOSS || shipment.receivedQty().signum() > 0
                    || shipment.lostQty().signum() > 0)) {
                throw new BusinessRuleException("A reason is required for this resolution", "SHIPMENT_REASON_REQUIRED");
            }
            UUID movement = null;
            if (kind == EventType.RECEIPT) {
                movement = movements.create(new StockMovementCreate(StockMovementType.IN, product.getId(), qty,
                        null, shipment.toWarehouseId(), "Warehouse shipment", null, reason), user,
                        Inbound.shipment(id, shipment.receivedQty().add(shipment.lostQty()))).id();
            }
            jdbc.update("""
                    insert into shipment_resolutions (id, shipment_id, kind, qty, reason, actor_id, created_at, movement_id)
                    values (?, ?, ?, ?, ?, ?, ?, ?)
                    """, UUID.randomUUID(), id, kind.name(), qty, reason, user.getUserId(), Timestamp.from(Instant.now()), movement);
            return detail(summary(tenant, id));
        });
    }

    private Detail detail(Shipment shipment) {
        List<Event> events = new ArrayList<>(jdbc.query("""
                select id, 'DISPATCH' as kind, qty, note as reason, user_id as actor_id, created_at, id as movement_id
                from stock_movements where id = ?
                """, this::mapEvent, shipment.id()));
        events.addAll(jdbc.query("""
                select id, kind, qty, reason, actor_id, created_at, movement_id from shipment_resolutions
                where shipment_id = ? order by created_at, id
                """, this::mapEvent, shipment.id()));
        return new Detail(shipment, events);
    }

    private Shipment summary(UUID tenant, UUID id) {
        return jdbc.query(SUMMARY + " and s.id = ?" + GROUP, this::mapShipment, tenant, id)
                .stream().findFirst().orElseThrow(ShipmentService::missing);
    }

    private Shipment mapShipment(ResultSet rs, int row) throws SQLException {
        var qty = rs.getBigDecimal("qty");
        var received = rs.getBigDecimal("received");
        var lost = rs.getBigDecimal("lost");
        return new Shipment(rs.getObject("id", UUID.class), rs.getObject("product_id", UUID.class),
                rs.getString("product_name"), rs.getObject("from_warehouse_id", UUID.class), rs.getString("source_name"),
                rs.getObject("to_warehouse_id", UUID.class), rs.getString("destination_name"), qty, received, lost,
                qty.subtract(received).subtract(lost), rs.getTimestamp("created_at").toInstant());
    }

    private Event mapEvent(ResultSet rs, int row) throws SQLException {
        return new Event(rs.getObject("id", UUID.class), EventType.valueOf(rs.getString("kind")),
                rs.getBigDecimal("qty"), rs.getString("reason"), rs.getObject("actor_id", UUID.class),
                rs.getTimestamp("created_at").toInstant(), rs.getObject("movement_id", UUID.class));
    }

    private void requireSite(UUID tenant, UUID site) {
        if (jdbc.queryForList("select id from warehouses where ecosystem_id = ? and id = ?", UUID.class, tenant, site)
                .isEmpty()) throw new ResourceNotFoundException("Warehouse not found");
    }

    private static String clean(String reason) {
        return reason == null || reason.isBlank() ? null : reason.strip();
    }

    private static void requireReader(CurrentUser user) {
        RoleChecker.requireRole(user, AppRole.admin, AppRole.warehouse_manager, AppRole.warehouse_worker, AppRole.inspector);
    }

    private static void requireOperator(CurrentUser user) {
        RoleChecker.requireRole(user, AppRole.admin, AppRole.warehouse_manager, AppRole.warehouse_worker);
    }

    private static ResourceNotFoundException missing() {
        return new ResourceNotFoundException("Shipment not found");
    }
}
