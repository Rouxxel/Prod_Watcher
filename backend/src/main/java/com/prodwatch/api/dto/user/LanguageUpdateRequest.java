package com.prodwatch.api.dto.user;

import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;

public record LanguageUpdateRequest(
        @NotNull @Pattern(regexp = "en|es", message = "must be en or es") String language) {}
