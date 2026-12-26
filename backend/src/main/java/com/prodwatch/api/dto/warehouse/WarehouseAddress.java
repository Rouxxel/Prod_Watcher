package com.prodwatch.api.dto.warehouse;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record WarehouseAddress(
        @NotBlank @Size(max = 2) String countryCode,
        @Size(max = 6) String regionCode,
        @NotBlank @Size(max = 255) String streetAddress) {}
