package com.prodwatch.api.dto.supplier;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record SupplierDetails(
        @NotBlank @Size(max = 128) String name,
        @Size(max = 128) String contactName,
        @Email @Size(max = 254) String contactEmail,
        @Size(max = 64) String contactPhone,
        @Size(max = 500) String paymentTerms) {

    public SupplierDetails {
        name = clean(name);
        contactName = clean(contactName);
        contactEmail = clean(contactEmail);
        contactPhone = clean(contactPhone);
        paymentTerms = clean(paymentTerms);
    }

    private static String clean(String value) {
        return value == null || value.isBlank() ? null : value.strip();
    }
}
