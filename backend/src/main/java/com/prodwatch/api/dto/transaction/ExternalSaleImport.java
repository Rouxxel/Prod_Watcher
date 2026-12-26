package com.prodwatch.api.dto.transaction;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

import com.prodwatch.api.dto.settings.CurrencyCode;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;

public final class ExternalSaleImport {
    private ExternalSaleImport() {}

    public record Sale(
            @NotBlank @Size(max = 120) @Pattern(regexp = "[^\\x00]+") String provider,
            @NotBlank @Size(max = 240) @Pattern(regexp = "[^\\x00]+") String externalReference,
            Instant issuedAt,
            UUID transactionId,
            @Valid TransactionCreate sale,
            @Valid ExpectedChange expectedChange) {}

    public record Correction(
            @NotBlank @Size(max = 120) @Pattern(regexp = "[^\\x00]+") String provider,
            @NotBlank @Size(max = 240) @Pattern(regexp = "[^\\x00]+") String externalReference,
            @NotBlank @Size(max = 240) @Pattern(regexp = "[^\\x00]+") String originalExternalReference,
            Instant issuedAt,
            @NotNull CorrectionType type) {}

    public record ExpectedChange(@NotNull @CurrencyCode String currency, @NotNull @Positive BigDecimal amount) {}

    public enum CorrectionType { REFUND, VOID }

    public record Reference(
            String provider, String externalReference, UUID transactionId,
            Instant issuedAt, String originalExternalReference, CorrectionType correctionType) {}
}
