package com.prodwatch.api.dto.settings;

import java.util.List;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;

public record TenderExchangePolicy(
        @NotNull @Positive Integer maxRateAgeSeconds,
        @NotNull @Size(max = 64) List<@Valid @NotNull ExchangeRate> rates) {}
