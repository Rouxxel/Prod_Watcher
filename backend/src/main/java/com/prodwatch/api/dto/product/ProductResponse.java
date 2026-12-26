package com.prodwatch.api.dto.product;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

import com.fasterxml.jackson.annotation.JsonInclude;

public record ProductResponse(
        UUID id,
        String name,
        String sku,
        String category,
        BigDecimal price,
        String priceCurrency,
        BigDecimal stock,
        UUID warehouseId,
        int lowStockThreshold,
        List<String> images,
        ProductUnits units,
        java.util.Map<UUID, BigDecimal> stockByWarehouse,
        ProductTax tax,
        @JsonInclude(JsonInclude.Include.NON_NULL) List<SupplierPartReference> supplierReferences,
        @JsonInclude(JsonInclude.Include.NON_EMPTY) List<SupplierPartReference> matchedSupplierReferences) {

    public ProductResponse(
            UUID id, String name, String sku, String category, BigDecimal price, String priceCurrency,
            int stock, UUID warehouseId, int lowStockThreshold, List<String> images) {
        this(id, name, sku, category, price, priceCurrency, BigDecimal.valueOf(stock), warehouseId, lowStockThreshold, images,
                ProductUnits.PIECES, java.util.Map.of(), null, null, null);
    }
}
