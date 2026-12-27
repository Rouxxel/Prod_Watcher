package com.prodwatch.api.dto.purchasing;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import com.fasterxml.jackson.annotation.JsonFormat;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.prodwatch.api.entity.ProductUnit;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

public record SupplierReceipt(Summary receipt, List<Line> lines) {
    public enum DocumentKind { DELIVERY, INVOICE, RECEIPT }

    public record Summary(UUID id, UUID warehouseId, UUID supplierId, String supplierName, UUID orderId,
            UUID actorId, DocumentKind documentKind, String documentReference, String documentDate,
            String sourceName, Instant confirmedAt) {}

    public record Line(UUID productId, String productName, String partNumber, ProductUnit baseUnit,
            BigDecimal confirmedQty, UUID orderLineId, UUID movementId,
            @JsonFormat(shape = JsonFormat.Shape.STRING) BigDecimal unitCost,
            String costCurrency, String lotCode,
            @JsonFormat(shape = JsonFormat.Shape.STRING) LocalDate expiryDate) {}

    public record ProductMatch(UUID productId, String productName, String partNumber, ProductUnit baseUnit,
            int quantityPrecision) {}

    public record ActualLine(@NotNull UUID productId, @NotBlank @Size(max = 128) String partNumber,
            UUID orderLineId, @NotNull BigDecimal quantity,
            @JsonInclude(JsonInclude.Include.NON_NULL) BigDecimal unitCost,
            @JsonInclude(JsonInclude.Include.NON_NULL) String costCurrency,
            @JsonInclude(JsonInclude.Include.NON_NULL) @Size(max = 128) String lotCode,
            @JsonInclude(JsonInclude.Include.NON_NULL)
            @JsonFormat(shape = JsonFormat.Shape.STRING) LocalDate expiryDate) {}

    public record Confirm(@NotNull UUID supplierId, UUID orderId, @NotNull DocumentKind documentKind,
            @NotBlank @Size(max = 512) String documentReference, @Size(max = 512) String documentDate,
            @NotNull byte[] sourceBytes, @NotBlank @Size(max = 255) String sourceName,
            @NotNull @Size(min = 1, max = 200) List<@NotNull @Valid ActualLine> lines) {}
}
