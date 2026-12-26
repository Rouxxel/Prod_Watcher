package com.prodwatch.api.dto.warehouse;

public record WarehouseAddressCheck(Outcome outcome) {
    public enum Outcome {
        MATCHED,
        COUNTRY_MISMATCH,
        REGION_MISMATCH,
        UNVERIFIED
    }
}
