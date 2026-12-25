package com.prodwatch.api.dto.counts;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;
import jakarta.validation.constraints.*;

public record PhysicalCount(
        UUID id, UUID productId, String sku, String productName, String baseUnit, int quantityPrecision,
        UUID warehouseId, String warehouseName, UUID startedBy, String startedByName, Instant startedAt,
        BigDecimal baselineQuantity, long baselineCutoff, UUID finishedBy, String finishedByName,
        Instant finishedAt, Long reviewedCutoff, BigDecimal expectedQuantity, BigDecimal countedQuantity,
        String reason, UUID adjustmentId) {
    public record Start(@NotNull UUID productId, @NotNull UUID warehouseId) {}
    public record Finish(@NotNull @PositiveOrZero Long reviewedCutoff,
            @NotNull @DecimalMin("0") @Digits(integer = 10, fraction = 3) BigDecimal countedQuantity,
            @NotBlank @Size(max = 240) String reason) {}
    public record Snapshot(BigDecimal quantity, long cutoff) {}
    public record Detail(PhysicalCount count, Snapshot review) {}
    public record Activity(UUID movementId, long position, String type, BigDecimal change,
            Instant createdAt, UUID userId, String userName) {}
}
