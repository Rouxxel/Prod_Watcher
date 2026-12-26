package com.prodwatch.api.dto.warehouse;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record WarehouseCreate(
        @NotBlank @Size(max = 255) String name,
        @Size(max = 255) String location,
        @Valid WarehouseAddress address,
        boolean reviewAddress) {
    public WarehouseCreate(String name, String location) {
        this(name, location, null, false);
    }
}
