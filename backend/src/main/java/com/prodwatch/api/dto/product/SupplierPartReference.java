package com.prodwatch.api.dto.product;

import java.util.UUID;

public record SupplierPartReference(UUID supplierId, String supplierName, String partNumber) {}
