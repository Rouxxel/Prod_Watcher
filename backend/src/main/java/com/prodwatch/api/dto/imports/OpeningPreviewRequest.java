package com.prodwatch.api.dto.imports;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record OpeningPreviewRequest(@NotBlank @Size(max = 2000000) String sheet, Columns columns) {
    public record Columns(String sku, String barcode, String warehouseId, String unit, String quantity) {
        public static final Columns DEFAULT = new Columns("sku", "barcode", "warehouseId", "unit", "quantity");
    }
}
