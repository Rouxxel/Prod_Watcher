package com.prodwatch.api.dto.purchasing;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

import com.prodwatch.api.entity.ProductUnit;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

public record PurchaseOrder(Summary order, List<Line> lines, List<StatusEvent> history) {
    public enum Status { DRAFT, ORDERED, CLOSED, CANCELLED }

    public record Summary(UUID id, UUID warehouseId, UUID supplierId, String supplierName, Status status,
            int version, Instant createdAt, Instant orderedAt) {}

    public record Line(UUID id, UUID productId, String productName, String sku, String partNumber,
            ProductUnit baseUnit, int quantityPrecision, BigDecimal requestedQty, BigDecimal orderedQty,
            BigDecimal receivedQty, BigDecimal remainingQty) {}

    public record StatusEvent(Status status, UUID actorId, Instant eventAt) {}

    public record Suggestion(UUID supplierId, String supplierName, UUID productId, String productName, String sku,
            String partNumber, ProductUnit baseUnit, int quantityPrecision, int threshold, BigDecimal onHandQty,
            BigDecimal outstandingQty, BigDecimal suggestedQty) {}

    public record DraftLine(@NotNull UUID productId, @NotBlank @Size(max = 128) String partNumber,
            @NotNull BigDecimal quantity) {}

    public record CreateDraft(@NotNull UUID supplierId, @Size(min = 1, max = 100) @NotNull
            List<@NotNull @Valid DraftLine> lines) {}

    public record EditDraft(@NotNull @Min(0) Integer version, @Size(min = 1, max = 100) @NotNull
            List<@NotNull @Valid DraftLine> lines) {}

    public record ChangeStatus(@NotNull @Min(0) Integer version, @NotNull Status status) {}
}
