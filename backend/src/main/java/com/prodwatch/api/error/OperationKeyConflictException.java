package com.prodwatch.api.error;

public class OperationKeyConflictException extends BusinessRuleException {
    public OperationKeyConflictException() {
        super("This operation key has already been used for a different request", "OPERATION_KEY_CONFLICT");
    }
}
