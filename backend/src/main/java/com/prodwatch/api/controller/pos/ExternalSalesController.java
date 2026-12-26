package com.prodwatch.api.controller.pos;

import com.prodwatch.api.config.RateLimit;
import com.prodwatch.api.dto.transaction.ExternalSaleImport;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.service.ExternalSaleImportService;

import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping(
        "${config.endpoints.transactions_endpoint.endpoint_prefix}${config.endpoints.transactions_endpoint.endpoint_route}/external-sales")
@Tag(name = "transactions")
public class ExternalSalesController {
    private final ExternalSaleImportService imports;

    public ExternalSalesController(ExternalSaleImportService imports) {
        this.imports = imports;
    }

    @RateLimit("transactions_endpoint")
    @PostMapping
    public ExternalSaleImport.Reference sale(
            @Valid @RequestBody ExternalSaleImport.Sale body, @AuthenticationPrincipal CurrentUser user) {
        return imports.recordSale(body, user);
    }

    @RateLimit("transactions_endpoint")
    @PostMapping("/corrections")
    public ExternalSaleImport.Reference correction(
            @Valid @RequestBody ExternalSaleImport.Correction body, @AuthenticationPrincipal CurrentUser user) {
        return imports.recordCorrection(body, user);
    }
}
