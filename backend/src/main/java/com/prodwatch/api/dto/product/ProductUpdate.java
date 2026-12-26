package com.prodwatch.api.dto.product;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

import com.prodwatch.api.dto.settings.CurrencyCode;

import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

/** PATCH body — {@code null} fields are left unchanged. */
public record ProductUpdate(
        @Size(max = 255) String name,
        @Size(max = ProductCreate.SKU_MAX_LENGTH) String sku,
        @Size(max = 128) String category,
        @DecimalMin("0.00") BigDecimal price,
        @CurrencyCode String priceCurrency,
        UUID warehouseId,
        @Min(0) Integer lowStockThreshold,
        List<@Size(max = 2048) String> images,
        ProductUnits units,
        @Valid ProductTax tax,
        List<@NotNull @Valid SupplierPartInput> supplierReferences) {

    public ProductUpdate(
            String name, String sku, String category, BigDecimal price, String priceCurrency,
            UUID warehouseId, Integer lowStockThreshold, List<String> images, ProductUnits units, ProductTax tax) {
        this(name, sku, category, price, priceCurrency, warehouseId, lowStockThreshold, images, units, tax, null);
    }

    public ProductUpdate(
            String name, String sku, String category, BigDecimal price, String priceCurrency,
            UUID warehouseId, Integer lowStockThreshold, List<String> images, ProductUnits units) {
        this(name, sku, category, price, priceCurrency, warehouseId, lowStockThreshold, images, units, null);
    }

    public ProductUpdate(
            String name, String sku, String category, BigDecimal price, String priceCurrency,
            UUID warehouseId, Integer lowStockThreshold, List<String> images) {
        this(name, sku, category, price, priceCurrency, warehouseId, lowStockThreshold, images, null, null);
    }
}
