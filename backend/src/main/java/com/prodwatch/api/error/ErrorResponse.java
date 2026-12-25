/**
 * #############################################################################
 * ### Error response body
 * ###
 * ### @file ErrorResponse.java
 * ### @author Sebastian Russo
 * ### @date 2026
 * #############################################################################
 *
 * Uniform JSON error shape returned by the GlobalExceptionHandler. Using a
 * single record keeps every error response consistent for API consumers.
 *
 * Example serialized body:
 *   { "status": 429, "error": "Too Many Requests",
 *     "detail": "Request rate limit exceeded. Please try again later." }
 */
package com.prodwatch.api.error;

import java.math.BigDecimal;

import com.fasterxml.jackson.annotation.JsonInclude;

public record ErrorResponse(int status, String error, String detail,
        @JsonInclude(JsonInclude.Include.NON_NULL) String code,
        @JsonInclude(JsonInclude.Include.NON_NULL) StockParameters params) {

    public record StockParameters(BigDecimal requested, BigDecimal available) {

        public StockParameters(int requested, int available) {
            this(BigDecimal.valueOf(requested), BigDecimal.valueOf(available));
        }
    }

    public ErrorResponse(int status, String error, String detail) {
        this(status, error, detail, null, null);
    }
}
