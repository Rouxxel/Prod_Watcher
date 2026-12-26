package com.prodwatch.api.dto.supplier;

import java.util.List;

import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import com.prodwatch.api.dto.product.CatalogTextDeserializer;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.Size;

public record ReceivingMatchRequest(
        @NotEmpty @Size(max = 200) @JsonDeserialize(contentUsing = CatalogTextDeserializer.class)
        List<@NotBlank @Size(max = 128) String> partNumbers) {}
