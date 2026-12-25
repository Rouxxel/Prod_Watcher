package com.prodwatch.api.service;

import java.math.BigDecimal;
import java.math.RoundingMode;

import com.prodwatch.api.entity.Product;
import com.prodwatch.api.error.BusinessRuleException;

final class StockQuantity {

    private static final BigDecimal LIMIT = BigDecimal.TEN.pow(10);

    private StockQuantity() {}

    static BigDecimal validate(Product product, BigDecimal quantity) {
        int precision = product.getQuantityPrecision();
        if (quantity == null || quantity.signum() <= 0 || quantity.compareTo(LIMIT) >= 0
                || quantity.stripTrailingZeros().scale() > precision) {
            throw new BusinessRuleException(
                    "Quantity must be positive, below 10000000000 and use at most " + precision
                            + " fractional digits for " + product.getSku(),
                    "INVALID_QUANTITY");
        }
        return quantity.setScale(precision, RoundingMode.UNNECESSARY);
    }
}
