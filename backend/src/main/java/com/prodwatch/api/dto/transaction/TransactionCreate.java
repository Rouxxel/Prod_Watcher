package com.prodwatch.api.dto.transaction;

import java.math.BigDecimal;
import java.util.List;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.prodwatch.api.dto.settings.CurrencyCode;
import com.prodwatch.api.dto.transaction.SalePayment.Input;

import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

public record TransactionCreate(
        @NotEmpty List<@Valid @NotNull CartItemDto> items,
        @NotNull @DecimalMin("0.00") BigDecimal subtotal,
        @NotNull @DecimalMin("0.00") BigDecimal tax,
        @NotNull @DecimalMin("0.00") BigDecimal total,
        @CurrencyCode String currency,
        @JsonInclude(JsonInclude.Include.NON_NULL) String quoteToken,
        @JsonInclude(JsonInclude.Include.NON_NULL) @Size(min = 1, max = 32)
                List<@Valid @NotNull Input> tenders,
        @JsonInclude(JsonInclude.Include.NON_NULL) @CurrencyCode String changeCurrency) {

    public TransactionCreate(List<CartItemDto> items, BigDecimal subtotal, BigDecimal tax, BigDecimal total,
            String currency, String quoteToken) {
        this(items, subtotal, tax, total, currency, quoteToken, null, null);
    }

    public TransactionCreate(List<CartItemDto> items, BigDecimal subtotal, BigDecimal tax, BigDecimal total, String currency) {
        this(items, subtotal, tax, total, currency, null);
    }

    public TransactionCreate(List<CartItemDto> items, BigDecimal subtotal, BigDecimal tax, BigDecimal total) {
        this(items, subtotal, tax, total, null);
    }
}
