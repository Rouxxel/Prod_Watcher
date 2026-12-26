package com.prodwatch.api.controller.inventory;

import java.util.UUID;

import com.prodwatch.api.config.RateLimit;
import com.prodwatch.api.dto.imports.OpeningImportRequest;
import com.prodwatch.api.dto.imports.OpeningImportResult;
import com.prodwatch.api.service.OpeningImportService;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import com.prodwatch.api.dto.imports.OpeningPreviewRequest;
import com.prodwatch.api.dto.imports.OpeningPreviewResponse;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.service.OpeningImportPreview;
import jakarta.validation.Valid;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("${config.endpoints.movements_endpoint.endpoint_prefix}/opening-imports")
public class OpeningImportController {
    private final OpeningImportPreview previews;

    private final OpeningImportService imports;

    public OpeningImportController(OpeningImportPreview previews, OpeningImportService imports) {
        this.previews = previews;
        this.imports = imports;
    }

    @PostMapping("/apply")
    @RateLimit("movements_endpoint")
    public OpeningImportResult apply(@Valid @RequestBody OpeningImportRequest body,
            @AuthenticationPrincipal CurrentUser user) {
        return imports.apply(body, user);
    }

    @GetMapping("/{key}")
    @RateLimit("movements_endpoint")
    public OpeningImportResult get(@PathVariable UUID key, @AuthenticationPrincipal CurrentUser user) {
        return imports.get(key, user);
    }

    @GetMapping("/{key}/progress")
    @RateLimit("movements_endpoint")
    public OpeningImportService.Progress progress(@PathVariable UUID key, @AuthenticationPrincipal CurrentUser user) {
        return imports.progress(key, user);
    }

    @PostMapping("/preview")
    @RateLimit("movements_endpoint")
    public OpeningPreviewResponse preview(@Valid @RequestBody OpeningPreviewRequest body,
            @AuthenticationPrincipal CurrentUser user) {
        return previews.preview(body, user);
    }
}
