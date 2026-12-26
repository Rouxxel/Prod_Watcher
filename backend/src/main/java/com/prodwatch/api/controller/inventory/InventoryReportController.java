package com.prodwatch.api.controller.inventory;

import java.io.IOException;
import java.nio.file.Files;
import java.util.UUID;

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

    @GetMapping("/export.xlsx")
    @RateLimit("movements_endpoint")
    public void workbook(@ModelAttribute Filter filter, @RequestParam(defaultValue = "en") String language,
            @AuthenticationPrincipal CurrentUser user, HttpServletResponse response) throws IOException {
        boolean spanish = "es".equals(language);
        UUID cutoff = reports.resolveCutoff(filter, user);
        try (var file = reports.workbook(cutoff, filter, user, spanish)) {
            sendFile(response, file, cutoff, InventoryReportService.WORKBOOK_CONTENT_TYPE,
                    (spanish ? "inventario-" : "inventory-") + file.day() + ".xlsx");
        }
    }

    @GetMapping("/export.pdf")
    @RateLimit("movements_endpoint")
    public void pdf(@ModelAttribute Filter filter, @RequestParam(defaultValue = "en") String language,
            @RequestParam(defaultValue = "full") String section, @AuthenticationPrincipal CurrentUser user,
            HttpServletResponse response) throws IOException {
        boolean spanish = "es".equals(language);
        UUID cutoff = reports.resolveCutoff(filter, user);
        try (var file = reports.pdf(cutoff, filter, user, spanish, section)) {
            String filename = switch (section) {
                case "products" -> spanish ? "productos" : "products";
                case "warehouses" -> spanish ? "almacenes" : "warehouses";
                case "stock-movements" -> spanish ? "movimientos-de-inventario" : "stock-movements";
                case "inventory-audit" -> spanish ? "auditoria-de-inventario" : "inventory-audit";
                default -> spanish ? "inventario" : "inventory";
            };
            sendFile(response, file, cutoff, "application/pdf", filename + "-" + file.day() + ".pdf");
        }
    }

    private static void sendFile(HttpServletResponse response, InventoryReportService.ReportFile file, UUID cutoff,
            String contentType, String filename) throws IOException {
        response.setContentType(contentType);
        response.setContentLengthLong(Files.size(file.path()));
        response.setHeader("Content-Disposition", "attachment; filename=" + filename);
        response.setHeader("X-Report-Cutoff", cutoff.toString());
        response.setHeader("Cache-Control", "no-store");
        Files.copy(file.path(), response.getOutputStream());
    }

    @GetMapping("/export.csv")
    @RateLimit("movements_endpoint")
    public void export(@ModelAttribute Filter filter, @AuthenticationPrincipal CurrentUser user,
            HttpServletResponse response) throws IOException {
        reports.export(reports.resolveCutoff(filter, user), filter, user, response);
    }
}
