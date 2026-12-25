package com.prodwatch.api.error;

public class WarehouseAssignmentConflictException extends BusinessRuleException {
    public WarehouseAssignmentConflictException() {
        super("Warehouse assignments changed; reload to edit", "WAREHOUSE_ASSIGNMENTS_CHANGED");
    }
}
