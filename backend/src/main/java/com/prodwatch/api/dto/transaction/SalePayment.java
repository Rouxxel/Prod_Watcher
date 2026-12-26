package com.prodwatch.api.dto.transaction;

import java.math.BigDecimal;
import java.util.List;

import com.prodwatch.api.dto.settings.CurrencyCode;
import com.prodwatch.api.dto.settings.ExchangeRate;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;

public record SalePayment(List<Tender> tenders, Change change) {
    public SalePayment {
        tenders = List.copyOf(tenders);
    }

    public enum Method {
        CASH, CARD, TRANSFER, OTHER
    }

    public record Input(
            @NotNull Method method,
            @NotNull @CurrencyCode String currency,
            @NotNull @Positive BigDecimal amount,
            @Valid ExchangeRate exchangeRate) {}

    public record Tender(
            Method method,
            String currency,
            BigDecimal amount,
            int currencyMinorUnits,
            BigDecimal saleAmount,
            ExchangeRate exchangeRate) {}

    public record Change(
            String currency,
            BigDecimal amount,
            int currencyMinorUnits,
            BigDecimal saleAmount,
            ExchangeRate exchangeRate) {}
}
