package com.prodwatch.api.error;

public class WarehouseAddressReviewConflictException extends BusinessRuleException {
    public WarehouseAddressReviewConflictException() {
        super("Warehouse address or review status changed; reload before approving",
                "WAREHOUSE_ADDRESS_REVIEW_CONFLICT");
    }
}
