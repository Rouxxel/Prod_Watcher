package com.prodwatch.api.error;

public class InsufficientStockException extends RuntimeException {

    private final ErrorResponse.StockParameters quantities;

    public InsufficientStockException(int requested, int available) {
        super("Insufficient stock: need " + requested + ", have " + available);
        this.quantities = new ErrorResponse.StockParameters(requested, available);
    }

    public ErrorResponse.StockParameters quantities() {
        return quantities;
    }
}
