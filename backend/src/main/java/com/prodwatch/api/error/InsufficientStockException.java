package com.prodwatch.api.error;

import java.math.BigDecimal;

public class InsufficientStockException extends RuntimeException {

    private final ErrorResponse.StockParameters quantities;

    public InsufficientStockException(int requested, int available) {
        this(BigDecimal.valueOf(requested), BigDecimal.valueOf(available));
    }

    public InsufficientStockException(BigDecimal requested, BigDecimal available) {
        super("Insufficient stock: need " + requested + ", have " + available);
        this.quantities = new ErrorResponse.StockParameters(requested, available);
    }

    public ErrorResponse.StockParameters quantities() {
        return quantities;
    }
}
