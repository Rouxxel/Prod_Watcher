package com.prodwatch.api.repository;

import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import com.prodwatch.api.dto.PageResponse;
import com.prodwatch.api.dto.purchasing.PurchaseOrder.*;
import com.prodwatch.api.dto.purchasing.SupplierReceipt;
import com.prodwatch.api.entity.ProductUnit;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class PurchaseOrderRepository {
    private static final String ORDERS = """
            select o.*, s.name as supplier_name from purchase_orders o
            join suppliers s on s.ecosystem_id = o.ecosystem_id and s.id = o.supplier_id
            where o.ecosystem_id = :tenant and o.warehouse_id = :site
            """;
    private static final String SUGGESTIONS = """
            with outstanding as (
                select l.product_id, sum(l.requested_qty - l.received_qty) as qty
                from purchase_orders o join purchase_order_lines l
                  on l.ecosystem_id = o.ecosystem_id and l.order_id = o.id
                where o.ecosystem_id = :tenant and o.warehouse_id = :site and o.status = 'ORDERED'
                group by l.product_id
            )
            select p.id as product_id, p.name as product_name, p.sku, p.base_unit, p.quantity_precision,
                   s.id as supplier_id, s.name as supplier_name, r.part_number, p.low_stock_threshold,
                   coalesce(b.quantity, 0) as on_hand, coalesce(o.qty, 0) as outstanding,
                   greatest(p.low_stock_threshold - coalesce(b.quantity, 0) - coalesce(o.qty, 0), 0) as suggested
            from products p
            join product_supplier_references r on r.ecosystem_id = p.ecosystem_id and r.product_id = p.id
            join suppliers s on s.ecosystem_id = r.ecosystem_id and s.id = r.supplier_id
            left join inventory_balances b
              on b.ecosystem_id = p.ecosystem_id and b.product_id = p.id and b.warehouse_id = :site
            left join outstanding o on o.product_id = p.id
            where p.ecosystem_id = :tenant and s.archived_at is null
              and (p.default_warehouse_id = :site or b.product_id is not null)
              and p.low_stock_threshold > 0 and coalesce(b.quantity, 0) < p.low_stock_threshold
            """;
    private final NamedParameterJdbcTemplate jdbc;

    public PurchaseOrderRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public PageResponse<Suggestion> suggestions(UUID tenant, UUID site, int page, int size) {
        return page(tenant, site, page, size, SUGGESTIONS,
                " order by lower(p.name), p.id, lower(s.name), s.id, r.part_number",
                (row, i) -> new Suggestion(id(row, "supplier_id"), row.getString("supplier_name"),
                        id(row, "product_id"), row.getString("product_name"), row.getString("sku"),
                        row.getString("part_number"), unit(row), row.getInt("quantity_precision"), row.getInt("low_stock_threshold"),
                        row.getBigDecimal("on_hand"), row.getBigDecimal("outstanding"), row.getBigDecimal("suggested")));
    }

    public PageResponse<Summary> orders(UUID tenant, UUID site, int page, int size) {
        return page(tenant, site, page, size, ORDERS, " order by o.created_at desc, o.id", this::summary);
    }

    private <T> PageResponse<T> page(UUID tenant, UUID site, int page, int size, String query, String order,
            RowMapper<T> mapper) {
        var params = scope(tenant, site).addValue("size", size).addValue("offset", (long) page * size);
        long total = jdbc.queryForObject("select count(*) from (" + query + ") as matching", params, Long.class);
        return new PageResponse<>(jdbc.query(query + order + " limit :size offset :offset", params, mapper),
                page, size, total);
    }

    public Optional<Summary> find(UUID tenant, UUID site, UUID order, boolean lock) {
        return jdbc.query(ORDERS + " and o.id = :orderId" + (lock ? " for update of o" : ""),
                scope(tenant, site).addValue("orderId", order), this::summary).stream().findFirst();
    }

    public List<Line> lines(UUID tenant, Summary order) {
        return jdbc.query("""
                select * from purchase_order_lines
                where ecosystem_id = :tenant and order_id = :orderId order by lower(product_name), product_id
                """, orderKey(tenant, order.id()), (row, i) -> {
            BigDecimal requested = row.getBigDecimal("requested_qty");
            BigDecimal received = row.getBigDecimal("received_qty");
            BigDecimal ordered = order.orderedAt() == null ? BigDecimal.ZERO : requested;
            BigDecimal remaining = order.status() == Status.ORDERED ? ordered.subtract(received) : BigDecimal.ZERO;
            return new Line(id(row, "id"), id(row, "product_id"), row.getString("product_name"),
                    row.getString("sku"), row.getString("part_number"), unit(row), row.getInt("quantity_precision"),
                    requested, ordered, received, remaining);
        });
    }

    public List<StatusEvent> history(UUID tenant, UUID order) {
        return jdbc.query("""
                select status, actor_id, event_at from purchase_order_status_events
                where ecosystem_id = :tenant and order_id = :orderId order by version
                """, orderKey(tenant, order), (row, i) ->
                new StatusEvent(status(row), id(row, "actor_id"), instant(row, "event_at")));
    }

    public boolean activeReferenceExists(UUID tenant, UUID site, UUID supplier, UUID product, String part) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                select exists (
                    select 1 from product_supplier_references r
                    join suppliers s on s.ecosystem_id = r.ecosystem_id and s.id = r.supplier_id
                    join products p on p.ecosystem_id = r.ecosystem_id and p.id = r.product_id
                    where r.ecosystem_id = :tenant and r.supplier_id = :supplier and r.product_id = :product
                      and r.part_number = :part and s.archived_at is null
                      and (p.default_warehouse_id = :site or exists (
                          select 1 from inventory_balances b where b.ecosystem_id = p.ecosystem_id
                            and b.product_id = p.id and b.warehouse_id = :site
                      ))
                )
                """, scope(tenant, site).addValue("supplier", supplier).addValue("product", product)
                        .addValue("part", part), Boolean.class));
    }

    public void create(UUID tenant, UUID site, UUID supplier, UUID order) {
        jdbc.update("""
                insert into purchase_orders (id, ecosystem_id, warehouse_id, supplier_id, status)
                values (:orderId, :tenant, :site, :supplier, 'DRAFT')
                """, scope(tenant, site).addValue("supplier", supplier).addValue("orderId", order));
    }

    public void replaceLines(UUID tenant, UUID order, List<Line> lines) {
        jdbc.update("""
                delete from purchase_order_lines where ecosystem_id = :tenant and order_id = :orderId
                """, orderKey(tenant, order));
        jdbc.batchUpdate("""
                insert into purchase_order_lines
                    (id, ecosystem_id, order_id, product_id, product_name, sku, part_number,
                     base_unit, quantity_precision, requested_qty)
                values (:id, :tenant, :orderId, :product, :name, :sku, :part, :unit, :precision, :qty)
                """, lines.stream().map(line -> orderKey(tenant, order).addValue("id", line.id())
                .addValue("product", line.productId()).addValue("name", line.productName())
                .addValue("sku", line.sku()).addValue("part", line.partNumber()).addValue("unit", line.baseUnit().name())
                .addValue("precision", line.quantityPrecision()).addValue("qty", line.requestedQty()))
                .toArray(MapSqlParameterSource[]::new));
    }

    public void update(UUID tenant, UUID order, Status status) {
        jdbc.update("""
                update purchase_orders set status = :status, version = version + 1,
                    ordered_at = case when :status = 'ORDERED' then clock_timestamp() else ordered_at end
                where ecosystem_id = :tenant and id = :orderId
                """, orderKey(tenant, order).addValue("status", status.name()));
    }

    public void recordStatus(UUID tenant, UUID order, int version, Status status, UUID actor) {
        jdbc.update("""
                insert into purchase_order_status_events (ecosystem_id, order_id, version, status, actor_id)
                values (:tenant, :orderId, :version, :status, :actor)
                """, orderKey(tenant, order).addValue("version", version).addValue("status", status.name())
                        .addValue("actor", actor));
    }

    public void receive(UUID tenant, UUID order, List<SupplierReceipt.Line> lines) {
        jdbc.batchUpdate("""
                update purchase_order_lines set received_qty = received_qty + :qty
                where ecosystem_id = :tenant and order_id = :orderId and id = :lineId
                """, lines.stream().map(line -> orderKey(tenant, order).addValue("lineId", line.orderLineId())
                .addValue("qty", line.confirmedQty())).toArray(MapSqlParameterSource[]::new));
        jdbc.update("""
                update purchase_orders set version = version + 1 where ecosystem_id = :tenant and id = :orderId
                """, orderKey(tenant, order));
    }

    private Summary summary(ResultSet row, int i) throws SQLException {
        return new Summary(id(row, "id"), id(row, "warehouse_id"), id(row, "supplier_id"),
                row.getString("supplier_name"), status(row), row.getInt("version"),
                instant(row, "created_at"), instant(row, "ordered_at"));
    }

    private static MapSqlParameterSource scope(UUID tenant, UUID site) {
        return new MapSqlParameterSource("tenant", tenant).addValue("site", site);
    }

    private static MapSqlParameterSource orderKey(UUID tenant, UUID order) {
        return new MapSqlParameterSource("tenant", tenant).addValue("orderId", order);
    }

    private static UUID id(ResultSet row, String column) throws SQLException {
        return row.getObject(column, UUID.class);
    }

    private static Instant instant(ResultSet row, String column) throws SQLException {
        Timestamp value = row.getTimestamp(column);
        return value == null ? null : value.toInstant();
    }

    private static ProductUnit unit(ResultSet row) throws SQLException {
        return ProductUnit.valueOf(row.getString("base_unit"));
    }

    private static Status status(ResultSet row) throws SQLException {
        return Status.valueOf(row.getString("status"));
    }
}
