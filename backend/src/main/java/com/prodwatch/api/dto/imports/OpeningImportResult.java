package com.prodwatch.api.dto.imports;

import java.util.UUID;

public record OpeningImportResult(UUID importKey, String previewId, int postedRows) {}
