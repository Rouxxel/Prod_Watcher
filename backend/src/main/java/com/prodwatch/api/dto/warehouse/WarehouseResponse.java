package com.prodwatch.api.dto.warehouse;

import java.util.UUID;

public record WarehouseResponse(
        UUID id, String name, String location, WarehouseAddress address, WarehouseAddressStatus addressStatus) {
    public WarehouseResponse(UUID id, String name, String location) {
        this(id, name, location, null, WarehouseAddressStatus.UNVERIFIED);
    }
}
