package com.prodwatch.api.controller.admin;

import java.io.IOException;
import java.util.Map;
import java.util.UUID;

import com.prodwatch.api.config.RateLimit;
import com.prodwatch.api.dto.supplier.ReceivingMatchRequest;
import com.prodwatch.api.error.BusinessRuleException;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.service.ReceivingPreviewService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("${config.endpoints.suppliers_endpoint.endpoint_prefix}${config.endpoints.suppliers_endpoint.endpoint_route}/{supplierId}/receiving-preview")
public class ReceivingPreviewController {
    private final ReceivingPreviewService preview;

    public ReceivingPreviewController(ReceivingPreviewService preview) {
        this.preview = preview;
    }

    @PostMapping(value = "/pdf", consumes = MediaType.APPLICATION_PDF_VALUE)
    @RateLimit("suppliers_endpoint")
    public ResponseEntity<Map<String, String>> extract(@PathVariable UUID supplierId, HttpServletRequest request,
            @RequestParam(required = false) UUID warehouseId, @RequestParam(required = false) UUID orderId,
            @AuthenticationPrincipal CurrentUser actor) {
        try {
            String text = preview.extractPdf(supplierId, warehouseId, orderId, request.getInputStream(), actor);
            return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of("text", text));
        } catch (IOException ignored) {
            throw new BusinessRuleException("No readable PDF text was available", "RECEIVING_DOCUMENT_UNREADABLE");
        }
    }

    @PostMapping(value = "/matches", consumes = MediaType.APPLICATION_JSON_VALUE)
    @RateLimit("suppliers_endpoint")
    public ResponseEntity<Map<String, UUID>> match(@PathVariable UUID supplierId,
            @RequestParam(required = false) UUID warehouseId, @RequestParam(required = false) UUID orderId,
            @Valid @RequestBody ReceivingMatchRequest request, @AuthenticationPrincipal CurrentUser actor) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(preview.match(supplierId, warehouseId, orderId, request.partNumbers(), actor));
    }
}
