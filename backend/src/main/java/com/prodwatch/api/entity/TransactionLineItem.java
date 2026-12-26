package com.prodwatch.api.entity;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.prodwatch.api.dto.product.ProductTax.PriceConvention;

public record TransactionLineItem(
        UUID productId, String name, String sku, BigDecimal qty, BigDecimal unitPrice, UUID warehouseId,
        @JsonInclude(JsonInclude.Include.NON_NULL) Amounts amounts) {

    public record Amounts(String categoryCode, PriceConvention priceConvention, BigDecimal rate, Instant effectiveFrom,
            boolean exempt, int bookingPrecision, BigDecimal net, BigDecimal tax, BigDecimal gross, BigDecimal rounding) {}
}
