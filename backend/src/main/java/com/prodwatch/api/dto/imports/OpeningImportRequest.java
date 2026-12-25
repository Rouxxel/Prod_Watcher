package com.prodwatch.api.dto.imports;

import java.util.UUID;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;

public record OpeningImportRequest(@NotNull UUID importKey,
        @NotNull @Pattern(regexp = "[0-9a-f]{64}") String previewId,
        @NotNull @Valid OpeningPreviewRequest source) {}
