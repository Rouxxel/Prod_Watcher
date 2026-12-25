package com.prodwatch.api.controller.inventory;

import java.io.IOException;

import com.prodwatch.api.config.RateLimit;
import com.prodwatch.api.dto.reports.InventoryReport.*;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.service.InventoryReportService;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("${config.endpoints.movements_endpoint.endpoint_prefix}${config.endpoints.movements_endpoint.endpoint_route}/report")
public class InventoryReportController {
    private final InventoryReportService reports;

    public InventoryReportController(InventoryReportService reports) {
        this.reports = reports;
    }

    @GetMapping
    @RateLimit("movements_endpoint")
    public Summary summary(@ModelAttribute Filter filter, @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "50") int size, @AuthenticationPrincipal CurrentUser user) {
        return reports.summary(reports.resolveCutoff(filter, user), filter, page, size, user);
    }

    @GetMapping("/movements")
    @RateLimit("movements_endpoint")
    public Detail movements(@ModelAttribute Filter filter, @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "50") int size, @AuthenticationPrincipal CurrentUser user) {
        return reports.movements(reports.resolveCutoff(filter, user), filter, page, size, user);
    }

    @GetMapping("/export.csv")
    @RateLimit("movements_endpoint")
    public void export(@ModelAttribute Filter filter, @AuthenticationPrincipal CurrentUser user,
            HttpServletResponse response) throws IOException {
        reports.export(reports.resolveCutoff(filter, user), filter, user, response);
    }
}
