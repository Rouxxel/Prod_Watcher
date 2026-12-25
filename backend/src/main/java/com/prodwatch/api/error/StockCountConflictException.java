package com.prodwatch.api.error;

public class StockCountConflictException extends BusinessRuleException {
    public StockCountConflictException(String message, String code) {
        super(message, code);
    }
}
