package com.prodwatch.api.dto.supplier;

import java.time.OffsetDateTime;
import java.util.UUID;

public record SupplierResponse(UUID id, String name, String contactName, String contactEmail,
        String contactPhone, String paymentTerms, OffsetDateTime archivedAt) {}
