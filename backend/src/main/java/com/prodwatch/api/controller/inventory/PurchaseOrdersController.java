package com.prodwatch.api.controller.inventory;

import java.util.UUID;

import com.prodwatch.api.dto.PageResponse;
import com.prodwatch.api.dto.purchasing.PurchaseOrder;
import com.prodwatch.api.dto.purchasing.PurchaseOrder.*;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.service.PurchaseOrderService;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/purchase-orders")
public class PurchaseOrdersController {
    private final PurchaseOrderService orders;

    public PurchaseOrdersController(PurchaseOrderService orders) {
        this.orders = orders;
    }

    @GetMapping("/suggestions")
    public PageResponse<Suggestion> suggestions(@RequestParam UUID warehouseId,
            @RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "25") int size,
            @AuthenticationPrincipal CurrentUser user) {
        return orders.suggestions(warehouseId, page, size, user);
    }

    @GetMapping
    public PageResponse<Summary> list(@RequestParam UUID warehouseId,
            @RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "25") int size,
            @AuthenticationPrincipal CurrentUser user) {
        return orders.list(warehouseId, page, size, user);
    }

    @GetMapping("/{id}")
    public PurchaseOrder get(@RequestParam UUID warehouseId, @PathVariable UUID id,
            @AuthenticationPrincipal CurrentUser user) {
        return orders.get(warehouseId, id, user);
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public PurchaseOrder create(@RequestParam UUID warehouseId, @RequestHeader("Idempotency-Key") UUID key,
            @Valid @RequestBody CreateDraft input, @AuthenticationPrincipal CurrentUser user) {
        return orders.create(warehouseId, key, input, user);
    }

    @PatchMapping("/{id}")
    public PurchaseOrder edit(@RequestParam UUID warehouseId, @PathVariable UUID id,
            @RequestHeader("Idempotency-Key") UUID key, @Valid @RequestBody EditDraft input,
            @AuthenticationPrincipal CurrentUser user) {
        return orders.edit(warehouseId, id, key, input, user);
    }

    @PostMapping("/{id}/status")
    public PurchaseOrder changeStatus(@RequestParam UUID warehouseId, @PathVariable UUID id,
            @RequestHeader("Idempotency-Key") UUID key, @Valid @RequestBody ChangeStatus input,
            @AuthenticationPrincipal CurrentUser user) {
        return orders.changeStatus(warehouseId, id, key, input, user);
    }
}
