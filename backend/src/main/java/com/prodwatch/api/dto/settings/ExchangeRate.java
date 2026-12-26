package com.prodwatch.api.dto.settings;

import java.math.BigDecimal;
import java.time.Instant;

import com.fasterxml.jackson.annotation.JsonFormat;

import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;

/** One unit of fromCurrency buys rate units of toCurrency. */
public record ExchangeRate(
        @NotNull @CurrencyCode String fromCurrency,
        @NotNull @CurrencyCode String toCurrency,
        @NotNull @Positive @Digits(integer = 12, fraction = 12)
                @JsonFormat(shape = JsonFormat.Shape.STRING) BigDecimal rate,
        @NotBlank @Size(max = 128) String source,
        @NotNull @JsonFormat(shape = JsonFormat.Shape.STRING) Instant asOf) {

    public boolean connects(String first, String second) {
        return (fromCurrency.equals(first) && toCurrency.equals(second))
                || (fromCurrency.equals(second) && toCurrency.equals(first));
    }

    public boolean matches(ExchangeRate confirmed) {
        return confirmed != null
                && fromCurrency.equals(confirmed.fromCurrency())
                && toCurrency.equals(confirmed.toCurrency())
                && rate.compareTo(confirmed.rate()) == 0
                && source.equals(confirmed.source())
                && asOf.equals(confirmed.asOf());
    }
}
