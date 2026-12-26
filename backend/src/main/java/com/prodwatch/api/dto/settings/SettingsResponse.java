package com.prodwatch.api.dto.settings;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;

public record SettingsResponse(
        String businessName,
        String contactEmail,
        BigDecimal taxRate,
        String taxLabel,
        String receiptFooter,
        String receiptLogoUrl,
        String businessMode,
        String businessCountry,
        String baseCurrency,
        String businessTimeZone,
        Boolean salesEnabled,
        Instant updatedAt,
        List<String> acceptedTenderCurrencies,
        TenderExchangePolicy tenderExchangePolicy) {

    public SettingsResponse {
        acceptedTenderCurrencies = acceptedTenderCurrencies == null ? List.of() : List.copyOf(acceptedTenderCurrencies);
        // Cached settings written before regional configuration had checkout enabled.
        if (salesEnabled == null) {
            salesEnabled = true;
        }
    }
}
