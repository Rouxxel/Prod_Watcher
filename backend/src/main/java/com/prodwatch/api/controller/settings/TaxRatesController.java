package com.prodwatch.api.controller.settings;

import java.util.List;
import com.prodwatch.api.config.RateLimit;
import com.prodwatch.api.dto.product.TaxRate;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.service.ProductTaxService;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("${config.endpoints.settings_endpoint.endpoint_prefix}${config.endpoints.settings_endpoint.endpoint_route}/tax-rates")
public class TaxRatesController {

    private final ProductTaxService taxes;

    public TaxRatesController(ProductTaxService taxes) {
        this.taxes = taxes;
    }

    @RateLimit("settings_endpoint")
    @GetMapping
    public List<TaxRate> schedule(@AuthenticationPrincipal CurrentUser user) {
        return taxes.schedule(user);
    }

    @RateLimit("settings_endpoint")
    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public void add(@Valid @RequestBody TaxRate rate, @AuthenticationPrincipal CurrentUser user) {
        taxes.addRate(rate, user);
    }
}
