package com.prodwatch.api.dto.product;

import java.math.BigDecimal;

public record StockCurrencySummary(String currency, BigDecimal value, long lowStock) {}
