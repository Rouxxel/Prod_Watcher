package com.prodwatch.api.controller.admin;

import java.util.List;
import java.util.UUID;

import com.prodwatch.api.config.RateLimit;
import com.prodwatch.api.dto.supplier.SupplierDetails;
import com.prodwatch.api.dto.supplier.SupplierResponse;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.service.SupplierService;

import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;

import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("${config.endpoints.suppliers_endpoint.endpoint_prefix}${config.endpoints.suppliers_endpoint.endpoint_route}")
@Tag(name = "suppliers")
public class SuppliersController {

    private final SupplierService suppliers;

    public SuppliersController(SupplierService suppliers) {
        this.suppliers = suppliers;
    }

    @GetMapping
    @RateLimit("suppliers_endpoint")
    public List<SupplierResponse> search(@RequestParam(defaultValue = "") String search,
            @RequestParam(defaultValue = "false") boolean includeArchived,
            @AuthenticationPrincipal CurrentUser actor) {
        return suppliers.search(search, includeArchived, actor);
    }

    @GetMapping("/{id}")
    @RateLimit("suppliers_endpoint")
    public SupplierResponse get(@PathVariable UUID id, @AuthenticationPrincipal CurrentUser actor) {
        return suppliers.get(id, actor);
    }

    @PostMapping
    @RateLimit("suppliers_endpoint")
    @ResponseStatus(HttpStatus.CREATED)
    public SupplierResponse create(@Valid @RequestBody SupplierDetails details,
            @AuthenticationPrincipal CurrentUser actor) {
        return suppliers.create(details, actor);
    }

    @PatchMapping("/{id}")
    @RateLimit("suppliers_endpoint")
    public SupplierResponse update(@PathVariable UUID id, @Valid @RequestBody SupplierDetails details,
            @AuthenticationPrincipal CurrentUser actor) {
        return suppliers.update(id, details, actor);
    }

    @PostMapping("/{id}/archive")
    @RateLimit("suppliers_endpoint")
    public SupplierResponse archive(@PathVariable UUID id, @AuthenticationPrincipal CurrentUser actor) {
        return suppliers.archive(id, actor);
    }
}
