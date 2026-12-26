package com.prodwatch.api.dto.product;

import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;

public record ProductTax(
        @NotNull @Pattern(regexp = ProductTax.CODE_PATTERN) String categoryCode,
        @NotNull PriceConvention priceConvention) {
    public static final String CODE_PATTERN = "[A-Za-z0-9_-]{1,64}";

    public enum PriceConvention { GROSS, NET }
}
