package com.prodwatch.api.controller.inventory;

import java.util.List;
import java.util.UUID;

import com.prodwatch.api.config.RateLimit;
import com.prodwatch.api.dto.shipments.Shipment;
import com.prodwatch.api.dto.shipments.Shipment.*;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.service.ShipmentService;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("${config.endpoints.shipments_endpoint.endpoint_prefix}${config.endpoints.shipments_endpoint.endpoint_route}")
public class ShipmentController {
    private final ShipmentService shipments;

    public ShipmentController(ShipmentService shipments) {
        this.shipments = shipments;
    }

    @GetMapping
    @RateLimit("shipments_endpoint")
    public List<Shipment> list(@RequestParam(required = false) UUID warehouseId,
            @AuthenticationPrincipal CurrentUser user) {
        return shipments.list(warehouseId, user);
    }

    @GetMapping("/destinations")
    @RateLimit("shipments_endpoint")
    public List<Destination> destinations(@RequestParam UUID fromWarehouseId, @AuthenticationPrincipal CurrentUser user) {
        return shipments.destinations(fromWarehouseId, user);
    }

    @GetMapping("/{id}")
    @RateLimit("shipments_endpoint")
    public Detail get(@PathVariable UUID id, @AuthenticationPrincipal CurrentUser user) {
        return shipments.get(id, user);
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    @RateLimit("shipments_endpoint")
    public Detail dispatch(@RequestHeader("Idempotency-Key") UUID key, @Valid @RequestBody Dispatch request,
            @AuthenticationPrincipal CurrentUser user) {
        return shipments.dispatch(key, request, user);
    }

    @PostMapping("/{id}/receipts")
    @ResponseStatus(HttpStatus.CREATED)
    @RateLimit("shipments_endpoint")
    public Detail receive(@PathVariable UUID id, @RequestHeader("Idempotency-Key") UUID key,
            @Valid @RequestBody Resolution request, @AuthenticationPrincipal CurrentUser user) {
        return shipments.resolve(id, key, request, EventType.RECEIPT, user);
    }

    @PostMapping("/{id}/losses")
    @ResponseStatus(HttpStatus.CREATED)
    @RateLimit("shipments_endpoint")
    public Detail loss(@PathVariable UUID id, @RequestHeader("Idempotency-Key") UUID key,
            @Valid @RequestBody Resolution request, @AuthenticationPrincipal CurrentUser user) {
        return shipments.resolve(id, key, request, EventType.LOSS, user);
    }
}
