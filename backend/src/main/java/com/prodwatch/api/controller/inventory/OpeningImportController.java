package com.prodwatch.api.controller.inventory;

import com.prodwatch.api.config.RateLimit;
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

    public OpeningImportController(OpeningImportPreview previews) {
        this.previews = previews;
    }

    @PostMapping("/preview")
    @RateLimit("movements_endpoint")
    public OpeningPreviewResponse preview(@Valid @RequestBody OpeningPreviewRequest body,
            @AuthenticationPrincipal CurrentUser user) {
        return previews.preview(body, user);
    }
}
