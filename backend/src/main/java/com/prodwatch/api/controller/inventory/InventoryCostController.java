package com.prodwatch.api.controller.inventory;

import java.time.YearMonth;
import java.util.UUID;

import com.prodwatch.api.config.RateLimit;
import com.prodwatch.api.dto.reports.InventoryCostReport.*;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.service.InventoryCostReportService;
import com.prodwatch.api.service.SettlementReportService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("${config.endpoints.movements_endpoint.endpoint_prefix}${config.endpoints.movements_endpoint.endpoint_route}/cost")
public class InventoryCostController {
    private final InventoryCostReportService inventory;
    private final SettlementReportService settlement;

    public InventoryCostController(InventoryCostReportService inventory, SettlementReportService settlement) {
        this.inventory = inventory;
        this.settlement = settlement;
    }

    public record MethodChange(@NotNull Method method) {}

    @GetMapping("/stock")
    @RateLimit("movements_endpoint")
    public ResponseEntity<Stock> stock(@RequestParam(required = false) UUID warehouseId,
            @RequestParam(defaultValue = "0") int page, @AuthenticationPrincipal CurrentUser user) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(inventory.stock(warehouseId, page, user));
    }

    @GetMapping("/margin")
    @RateLimit("movements_endpoint")
    public ResponseEntity<Margin> margin(@RequestParam @DateTimeFormat(pattern = "uuuu-MM") YearMonth businessMonth,
            @RequestParam(required = false) UUID warehouseId, @AuthenticationPrincipal CurrentUser user) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(settlement.margin(businessMonth, warehouseId, user));
    }

    @PatchMapping("/method")
    @RateLimit("movements_endpoint")
    public ResponseEntity<MethodStatus> configure(@Valid @RequestBody MethodChange input,
            @AuthenticationPrincipal CurrentUser user) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(inventory.configure(input.method(), user));
    }
}
