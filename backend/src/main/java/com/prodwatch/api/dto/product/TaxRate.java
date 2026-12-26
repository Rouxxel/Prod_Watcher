package com.prodwatch.api.dto.product;

import java.math.BigDecimal;
import java.time.Instant;

import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;

public record TaxRate(
        @NotNull @Pattern(regexp = ProductTax.CODE_PATTERN) String categoryCode,
        @NotNull Instant effectiveFrom,
        Instant effectiveUntil,
        @NotNull @DecimalMin("0") @DecimalMax("1") @Digits(integer = 1, fraction = 6) BigDecimal rate,
        @NotNull Boolean exempt) {}
