package com.prodwatch.api.dto.imports;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

import com.prodwatch.api.entity.ProductUnit;

public record OpeningPreviewResponse(String previewId, boolean valid, List<Row> rows) {
    public record Row(int rowNumber, String sku, String barcode, String warehouse, String unit, String quantity,
            UUID productId, String resolvedSku, UUID warehouseId, String warehouseName,
            ProductUnit baseUnit, BigDecimal baseQuantity, List<String> errors) {}
}
