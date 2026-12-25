package com.prodwatch.api.dto.movement;

import java.math.BigDecimal;
import java.util.UUID;

import com.prodwatch.api.entity.StockMovementType;

import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.NotNull;

public record StockMovementCreate(
        @NotNull StockMovementType type,
        @NotNull UUID productId,
        @NotNull @Positive BigDecimal qty,
        UUID fromWarehouseId,
        UUID toWarehouseId,
        String provider,
        String recipient,
        String note) {

    public StockMovementCreate(
            StockMovementType type, UUID productId, int qty, UUID fromWarehouseId, UUID toWarehouseId,
            String provider, String recipient, String note) {
        this(type, productId, BigDecimal.valueOf(qty), fromWarehouseId, toWarehouseId, provider, recipient, note);
    }
}
