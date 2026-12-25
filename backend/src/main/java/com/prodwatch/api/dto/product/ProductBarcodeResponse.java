package com.prodwatch.api.dto.product;

import java.math.BigDecimal;

import com.prodwatch.api.entity.ProductBarcode.Kind;

public record ProductBarcodeResponse(ProductResponse product, Kind kind, BigDecimal baseUnitsPerScan) {}
