package com.prodwatch.api.repository;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import com.prodwatch.api.dto.supplier.SupplierDetails;
import com.prodwatch.api.dto.supplier.SupplierResponse;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class SupplierRepository {

    private static final String SELECT_DETAILS = """
            SELECT id, name, contact_name, contact_email, contact_phone, payment_terms, archived_at
            FROM suppliers
            """;

    private final JdbcTemplate jdbc;

    public SupplierRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public List<SupplierResponse> search(UUID ecosystemId, String nameKey, boolean includeArchived) {
        return jdbc.query(SELECT_DETAILS + """
                WHERE ecosystem_id = ? AND (? OR archived_at IS NULL) AND POSITION(? IN name_key) > 0
                ORDER BY name_key
                """, this::map, ecosystemId, includeArchived, nameKey);
    }

    public Optional<SupplierResponse> findById(UUID ecosystemId, UUID id) {
        return jdbc.query(SELECT_DETAILS + "WHERE ecosystem_id = ? AND id = ?",
                this::map, ecosystemId, id).stream().findFirst();
    }

    public Optional<UUID> findIdByName(UUID ecosystemId, String nameKey) {
        return jdbc.query("SELECT id FROM suppliers WHERE ecosystem_id = ? AND name_key = ?",
                (row, index) -> row.getObject("id", UUID.class), ecosystemId, nameKey).stream().findFirst();
    }

    public void insert(UUID ecosystemId, UUID id, String nameKey, SupplierDetails details) {
        jdbc.update("""
                INSERT INTO suppliers (ecosystem_id, id, name, name_key, contact_name, contact_email,
                    contact_phone, payment_terms)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """, ecosystemId, id, details.name(), nameKey, details.contactName(), details.contactEmail(),
                details.contactPhone(), details.paymentTerms());
    }

    public void update(UUID ecosystemId, UUID id, String nameKey, SupplierDetails details) {
        jdbc.update("""
                UPDATE suppliers
                SET name = ?, name_key = ?, contact_name = ?, contact_email = ?, contact_phone = ?, payment_terms = ?
                WHERE ecosystem_id = ? AND id = ?
                """, details.name(), nameKey, details.contactName(), details.contactEmail(), details.contactPhone(),
                details.paymentTerms(), ecosystemId, id);
    }

    public void archive(UUID ecosystemId, UUID id) {
        jdbc.update("""
                UPDATE suppliers SET archived_at = CURRENT_TIMESTAMP
                WHERE ecosystem_id = ? AND id = ? AND archived_at IS NULL
                """, ecosystemId, id);
    }

    private SupplierResponse map(ResultSet row, int index) throws SQLException {
        return new SupplierResponse(row.getObject("id", UUID.class), row.getString("name"),
                row.getString("contact_name"), row.getString("contact_email"), row.getString("contact_phone"),
                row.getString("payment_terms"), row.getObject("archived_at", OffsetDateTime.class));
    }
}
