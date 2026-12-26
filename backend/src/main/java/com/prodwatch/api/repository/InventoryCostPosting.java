package com.prodwatch.api.repository;

import java.math.BigDecimal;
import java.util.UUID;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class InventoryCostPosting {
    private final JdbcTemplate jdbc;

    public InventoryCostPosting(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public record Inbound(UUID sourceMovement, BigDecimal sourceOffset, BigDecimal unitCost, String currency) {
        public static Inbound purchase(BigDecimal unitCost, String currency) {
            return new Inbound(null, BigDecimal.ZERO, unitCost, currency);
        }

        public static Inbound shipment(UUID dispatch, BigDecimal processed) {
            return new Inbound(dispatch, processed, null, null);
        }
    }

    // Hibernate assigns movement IDs when it persists the entities. The deferred foreign keys
    // allow these facts to be present when the movement insert is flushed in the same transaction.
    public void inbound(UUID movement, Inbound input) {
        jdbc.update("""
                insert into inventory_cost_inputs (movement_id, source_movement_id, source_offset, unit_cost, currency)
                values (?, ?, ?, ?, ?)
                """, movement, input.sourceMovement(), input.sourceOffset(), input.unitCost(), input.currency());
    }

    public void sale(UUID movement, UUID transaction, int line) {
        jdbc.update("""
                insert into inventory_cost_inputs (movement_id, transaction_id, line_index, sale)
                values (?, ?, ?, true)
                """, movement, transaction, line);
    }

    public void reversal(UUID movement, UUID transaction, int line) {
        jdbc.update("""
                insert into inventory_cost_inputs (movement_id, transaction_id, line_index, source_movement_id)
                values (?, ?, ?, (select movement_id from inventory_cost_inputs
                    where transaction_id = ? and line_index = ? and sale))
                """, movement, transaction, line, transaction, line);
    }
}
