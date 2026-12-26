package com.prodwatch.api.dto.settings;

import java.math.BigDecimal;
import java.util.List;

import jakarta.validation.Valid;

import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/** PATCH body — {@code null} fields are left unchanged. */
public record SettingsUpdateRequest(
        @Size(max = 255) String businessName,
        @Email @Size(max = 255) String contactEmail,
        @DecimalMin("0") @DecimalMax("1") BigDecimal taxRate,
        @Size(max = 64) String taxLabel,
        @Size(max = 500) String receiptFooter,
        @Pattern(regexp = "^(https?://).*$", message = "must be an http or https URL")
                @Size(max = 2048)
                String receiptLogoUrl,
        @Pattern(regexp = "auto|single|multi", message = "must be auto, single, or multi") String businessMode,
        @Pattern(regexp = "DE|VE", message = "must be DE or VE") String businessCountry,
        @CurrencyCode String baseCurrency,
        @BusinessZone String businessTimeZone,
        Boolean salesEnabled,
        @Size(max = 256) List<@NotNull @CurrencyCode String> acceptedTenderCurrencies,
        @Valid TenderExchangePolicy tenderExchangePolicy) {

    public SettingsUpdateRequest(String businessName, String contactEmail, BigDecimal taxRate, String taxLabel,
            String receiptFooter, String receiptLogoUrl, String businessMode, String businessCountry,
            String baseCurrency, String businessTimeZone, Boolean salesEnabled) {
        this(businessName, contactEmail, taxRate, taxLabel, receiptFooter, receiptLogoUrl, businessMode,
                businessCountry, baseCurrency, businessTimeZone, salesEnabled, null, null);
    }
}
