package com.prodwatch.api.dto.product;

import com.fasterxml.jackson.databind.annotation.JsonDeserialize;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record SupplierPartInput(
        @JsonDeserialize(using = CatalogTextDeserializer.class) @NotBlank @Size(max = 128) String supplierName,
        @JsonDeserialize(using = CatalogTextDeserializer.class) @NotBlank @Size(max = 128) String partNumber) {}
