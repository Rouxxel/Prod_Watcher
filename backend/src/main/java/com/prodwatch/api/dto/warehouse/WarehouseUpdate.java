package com.prodwatch.api.dto.warehouse;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Size;

/** A supplied address replaces the full structured address. Omitted fields are unchanged. */
public record WarehouseUpdate(
        @Size(max = 255) String name,
        @Size(max = 255) String location,
        @Valid WarehouseAddress address,
        Boolean reviewAddress) {
    public WarehouseUpdate(String name, String location) {
        this(name, location, null, null);
    }
}
