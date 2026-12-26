package com.prodwatch.api.repository;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import com.prodwatch.api.dto.product.SupplierPartReference;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class ProductSupplierReferenceRepository {

    private final JdbcTemplate jdbc;

    public ProductSupplierReferenceRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    // Supplier creation runs under the workspace's catalog allocation lock.
    public SupplierPartReference resolveSupplier(UUID ecosystemId, String name, String nameKey, String partNumber) {
        var suppliers = jdbc.query("""
                SELECT id, name FROM suppliers WHERE ecosystem_id = ? AND name_key = ?
                """, (row, index) -> new SupplierPartReference(
                        row.getObject("id", UUID.class), row.getString("name"), partNumber), ecosystemId, nameKey);
        if (!suppliers.isEmpty()) {
            return suppliers.get(0);
        }
        UUID supplierId = UUID.randomUUID();
        jdbc.update("INSERT INTO suppliers (id, ecosystem_id, name, name_key) VALUES (?, ?, ?, ?)",
                supplierId, ecosystemId, name, nameKey);
        return new SupplierPartReference(supplierId, name, partNumber);
    }

    public Optional<UUID> findProductId(UUID ecosystemId, UUID supplierId, String partNumber) {
        return jdbc.query("""
                SELECT product_id FROM product_supplier_references
                WHERE ecosystem_id = ? AND supplier_id = ? AND part_number = ?
                """, (row, index) -> row.getObject("product_id", UUID.class),
                ecosystemId, supplierId, partNumber).stream().findFirst();
    }

    public List<SupplierPartReference> findForProduct(UUID ecosystemId, UUID productId) {
        return jdbc.query("""
                SELECT s.id, s.name, r.part_number
                FROM product_supplier_references r
                JOIN suppliers s ON s.ecosystem_id = r.ecosystem_id AND s.id = r.supplier_id
                WHERE r.ecosystem_id = ? AND r.product_id = ?
                ORDER BY s.name_key, r.part_number
                """, (row, index) -> new SupplierPartReference(
                        row.getObject("id", UUID.class), row.getString("name"), row.getString("part_number")),
                ecosystemId, productId);
    }

    public void replace(UUID ecosystemId, UUID productId, List<SupplierPartReference> references) {
        jdbc.update("DELETE FROM product_supplier_references WHERE ecosystem_id = ? AND product_id = ?",
                ecosystemId, productId);
        var rows = new ArrayList<Object[]>(references.size());
        for (var reference : references) {
            rows.add(new Object[]{ecosystemId, reference.supplierId(), reference.partNumber(), productId});
        }
        jdbc.batchUpdate("""
                INSERT INTO product_supplier_references (ecosystem_id, supplier_id, part_number, product_id)
                VALUES (?, ?, ?, ?)
                """, rows);
    }
}
