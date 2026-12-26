package com.prodwatch.api.dto.product;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

import com.prodwatch.api.dto.settings.CurrencyCode;

import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

public record ProductCreate(
        @NotBlank @Size(max = 255) String name,
        @Size(max = SKU_MAX_LENGTH) String sku,
        @NotBlank @Size(max = 128) String category,
        @NotNull @DecimalMin("0.00") BigDecimal price,
        @CurrencyCode String priceCurrency,
        @NotNull UUID warehouseId,
        @Min(0) int lowStockThreshold,
        @NotNull List<@NotBlank String> images,
        ProductUnits units,
        @Valid ProductTax tax,
        List<@NotNull @Valid SupplierPartInput> supplierReferences) {

    public static final int SKU_MAX_LENGTH = 64;

    public ProductCreate {
        if (sku != null && sku.isBlank()) {
            sku = null;
        }
    }

    public ProductCreate(
            String name, String sku, String category, BigDecimal price, String priceCurrency,
            UUID warehouseId, int lowStockThreshold, List<String> images, ProductUnits units, ProductTax tax) {
        this(name, sku, category, price, priceCurrency, warehouseId, lowStockThreshold, images, units, tax, null);
    }

    public ProductCreate(
            String name, String sku, String category, BigDecimal price, String priceCurrency,
            UUID warehouseId, int lowStockThreshold, List<String> images, ProductUnits units) {
        this(name, sku, category, price, priceCurrency, warehouseId, lowStockThreshold, images, units, null);
    }

    public ProductCreate(
            String name, String sku, String category, BigDecimal price, String priceCurrency,
            UUID warehouseId, int lowStockThreshold, List<String> images) {
        this(name, sku, category, price, priceCurrency, warehouseId, lowStockThreshold, images, null, null);
    }
}
