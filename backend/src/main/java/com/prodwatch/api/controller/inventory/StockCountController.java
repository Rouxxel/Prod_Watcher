package com.prodwatch.api.controller.inventory;

import java.util.UUID;
import com.prodwatch.api.config.RateLimit;
import com.prodwatch.api.dto.PageResponse;
import com.prodwatch.api.dto.counts.PhysicalCount;
import com.prodwatch.api.dto.counts.PhysicalCount.*;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.service.StockCountService;
import jakarta.validation.Valid;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("${config.endpoints.movements_endpoint.endpoint_prefix}/stock-counts")
public class StockCountController {
    private final StockCountService counts;

    public StockCountController(StockCountService counts) {
        this.counts = counts;
    }

    @PostMapping
    @RateLimit("movements_endpoint")
    public Detail start(@Valid @RequestBody Start body, @AuthenticationPrincipal CurrentUser user) {
        return counts.start(body, user);
    }

    @GetMapping
    @RateLimit("movements_endpoint")
    public PageResponse<PhysicalCount> list(@RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "25") int size, @AuthenticationPrincipal CurrentUser user) {
        return counts.list(page, size, user);
    }

    @GetMapping("/{id}")
    @RateLimit("movements_endpoint")
    public Detail read(@PathVariable UUID id, @AuthenticationPrincipal CurrentUser user) {
        return counts.get(id, user);
    }

    @GetMapping("/{id}/movements")
    @RateLimit("movements_endpoint")
    public PageResponse<Activity> movements(@PathVariable UUID id, @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "25") int size, @AuthenticationPrincipal CurrentUser user) {
        return counts.movements(id, page, size, user);
    }

    @PostMapping("/{id}/finalize")
    @RateLimit("movements_endpoint")
    public Detail finish(@PathVariable UUID id, @Valid @RequestBody Finish body,
            @AuthenticationPrincipal CurrentUser user) {
        return counts.finish(id, body, user);
    }
}
