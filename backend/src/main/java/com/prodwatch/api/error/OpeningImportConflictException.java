package com.prodwatch.api.error;

public class OpeningImportConflictException extends BusinessRuleException {
    public OpeningImportConflictException(String message, String code) {
        super(message, code);
    }
}
