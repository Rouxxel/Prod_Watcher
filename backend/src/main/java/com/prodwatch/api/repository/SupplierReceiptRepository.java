package com.prodwatch.api.repository;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import com.prodwatch.api.dto.purchasing.SupplierReceipt.*;
import com.prodwatch.api.entity.ProductUnit;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class SupplierReceiptRepository {
    private static final String SUMMARIES = """
            select id, warehouse_id, supplier_id, supplier_name, order_id, actor_id,
                document_kind, document_reference, document_date, source_name, confirmed_at
            from supplier_receipts where ecosystem_id = ? and warehouse_id = ?
            """;
    private final JdbcTemplate jdbc;
    private final NamedParameterJdbcTemplate named;

    public SupplierReceiptRepository(NamedParameterJdbcTemplate named) {
        this.named = named;
        this.jdbc = named.getJdbcTemplate();
    }

    public List<ProductMatch> match(UUID tenant, UUID supplier, List<String> partNumbers) {
        return named.query("""
                select p.id, p.name, r.part_number, p.base_unit, p.quantity_precision
                from product_supplier_references r
                join products p on p.ecosystem_id = r.ecosystem_id and p.id = r.product_id
                join suppliers s on s.ecosystem_id = r.ecosystem_id and s.id = r.supplier_id
                where r.ecosystem_id = :tenant and r.supplier_id = :supplier and s.archived_at is null
                    and r.part_number in (:parts)
                """, Map.of("tenant", tenant, "supplier", supplier, "parts", partNumbers),
                (row, i) -> new ProductMatch(id(row, "id"), row.getString("name"), row.getString("part_number"),
                        ProductUnit.valueOf(row.getString("base_unit")), row.getInt("quantity_precision")));
    }

    public List<Summary> list(UUID tenant, UUID site, int page) {
        return jdbc.query(SUMMARIES + " order by confirmed_at desc, id limit 26 offset ?",
                this::summary, tenant, site, (long) page * 25);
    }

    public Optional<Summary> find(UUID tenant, UUID site, UUID id) {
        return jdbc.query(SUMMARIES + " and id = ?", this::summary, tenant, site, id).stream().findFirst();
    }

    public List<Line> lines(UUID tenant, UUID receipt) {
        return jdbc.query("""
                select line.*, cost.unit_cost, cost.currency as cost_currency
                from supplier_receipt_lines line
                left join inventory_cost_inputs cost on cost.movement_id = line.movement_id
                where line.ecosystem_id = ? and line.receipt_id = ?
                order by lower(line.product_name), line.product_id
                """, (row, i) -> new Line(id(row, "product_id"), row.getString("product_name"),
                row.getString("part_number"), ProductUnit.valueOf(row.getString("base_unit")),
                row.getBigDecimal("confirmed_qty"), id(row, "order_line_id"), id(row, "movement_id"),
                row.getBigDecimal("unit_cost"), row.getString("cost_currency"), row.getString("lot_code"),
                row.getObject("expiry_date", LocalDate.class)),
                tenant, receipt);
    }

    public record Attachment(String name, byte[] bytes) {}

    public Optional<Attachment> attachment(UUID tenant, UUID site, UUID id) {
        return jdbc.query("""
                select source_name, source_bytes from supplier_receipts
                where ecosystem_id = ? and warehouse_id = ? and id = ?
                """, (row, i) -> new Attachment(row.getString("source_name"), row.getBytes("source_bytes")),
                tenant, site, id).stream().findFirst();
    }

    public boolean insert(UUID tenant, UUID site, UUID id, UUID actor, String supplierName, Confirm input,
            String referenceKey, String digest) {
        return jdbc.update("""
                insert into supplier_receipts (ecosystem_id, warehouse_id, id, actor_id, supplier_id,
                    supplier_name, order_id, document_kind, document_reference, reference_key, document_date,
                    source_name, source_digest, source_bytes)
                values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) on conflict do nothing
                """, tenant, site, id, actor, input.supplierId(), supplierName, input.orderId(),
                input.documentKind().name(), input.documentReference().strip(), referenceKey, input.documentDate(),
                input.sourceName(), digest, input.sourceBytes()) == 1;
    }

    public void insertLines(UUID tenant, UUID receipt, UUID order, List<Line> lines) {
        jdbc.batchUpdate("""
                insert into supplier_receipt_lines (ecosystem_id, receipt_id, product_id, product_name,
                    part_number, base_unit, confirmed_qty, order_id, order_line_id, movement_id, lot_code, expiry_date)
                values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, lines.stream().map(line -> new Object[]{tenant, receipt, line.productId(), line.productName(),
                line.partNumber(), line.baseUnit().name(), line.confirmedQty(), order, line.orderLineId(),
                line.movementId(), line.lotCode(), line.expiryDate()}).toList());
    }

    private Summary summary(ResultSet row, int i) throws SQLException {
        return new Summary(id(row, "id"), id(row, "warehouse_id"), id(row, "supplier_id"),
                row.getString("supplier_name"), id(row, "order_id"), id(row, "actor_id"),
                DocumentKind.valueOf(row.getString("document_kind")), row.getString("document_reference"),
                row.getString("document_date"), row.getString("source_name"), row.getTimestamp("confirmed_at").toInstant());
    }

    private static UUID id(ResultSet row, String column) throws SQLException {
        return row.getObject(column, UUID.class);
    }
}
