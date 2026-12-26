package com.prodwatch.api.dto.transaction;

import java.math.BigDecimal;
import java.util.List;

import com.prodwatch.api.entity.TransactionLineItem;

public record SaleQuote(List<TransactionLineItem> items, BigDecimal subtotal, BigDecimal tax,
        BigDecimal total, String currency, String quoteToken) {}
