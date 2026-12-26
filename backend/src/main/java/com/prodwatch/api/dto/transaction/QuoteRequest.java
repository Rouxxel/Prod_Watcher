package com.prodwatch.api.dto.transaction;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;

public record QuoteRequest(@NotEmpty List<@Valid @NotNull Line> items) {
    public record Line(@NotNull UUID productId, @NotNull @Positive BigDecimal qty, UUID warehouseId) {}
}
