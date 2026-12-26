package com.prodwatch.api.error;

public class ExternalSaleReferenceConflictException extends BusinessRuleException {
    public ExternalSaleReferenceConflictException(String message) {
        super(message, "EXTERNAL_SALE_REFERENCE_CONFLICT");
    }
}
