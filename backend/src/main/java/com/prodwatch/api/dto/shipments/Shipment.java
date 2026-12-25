package com.prodwatch.api.dto.shipments;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;

public record Shipment(UUID id, UUID productId, String productName,
        UUID fromWarehouseId, String fromWarehouseName, UUID toWarehouseId, String toWarehouseName,
        BigDecimal dispatchedQty, BigDecimal receivedQty, BigDecimal lostQty, BigDecimal inTransitQty,
        Instant dispatchedAt) {
    public record Dispatch(@NotNull UUID productId, @NotNull UUID fromWarehouseId, @NotNull UUID toWarehouseId,
            @NotNull @Positive BigDecimal qty, @Size(max = 240) String reason) {}
    public record Resolution(@NotNull @Positive BigDecimal qty, @Size(max = 240) String reason) {}
    public enum EventType { DISPATCH, RECEIPT, LOSS }
    public record Event(UUID id, EventType type, BigDecimal qty, String reason, UUID actorId, Instant createdAt,
            UUID movementId) {}
    public record Detail(Shipment shipment, List<Event> events) {}
    public record Destination(UUID id, String name) {}
}
