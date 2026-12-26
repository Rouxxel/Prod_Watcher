package com.prodwatch.api.controller.inventory;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.prodwatch.api.config.RateLimit;
import com.prodwatch.api.dto.purchasing.SupplierReceipt;
import com.prodwatch.api.dto.purchasing.SupplierReceipt.Confirm;
import com.prodwatch.api.dto.purchasing.SupplierReceipt.ProductMatch;
import com.prodwatch.api.dto.supplier.ReceivingMatchRequest;
import com.prodwatch.api.error.BusinessRuleException;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.service.SupplierReceiptService;
import com.prodwatch.api.service.SupplierReceiptService.History;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.Validator;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/supplier-receipts")
public class SupplierReceiptsController {
    // Base64 for a photo up to 8 MiB, plus bounded document and line metadata.
    private static final int MAX_REQUEST = 12 * 1024 * 1024;
    private final SupplierReceiptService receipts;
    private final ObjectMapper json;
    private final Validator validator;

    public SupplierReceiptsController(SupplierReceiptService receipts, ObjectMapper json, Validator validator) {
        this.receipts = receipts;
        this.json = json;
        this.validator = validator;
    }

    @PostMapping(consumes = MediaType.APPLICATION_JSON_VALUE)
    @RateLimit("suppliers_endpoint")
    public ResponseEntity<SupplierReceipt> confirm(@RequestParam UUID warehouseId,
            @RequestHeader("Idempotency-Key") UUID key, HttpServletRequest request,
            @AuthenticationPrincipal CurrentUser user) {
        receipts.requireWritableWarehouse(warehouseId, user);
        Confirm input = readConfirmation(request);
        return ResponseEntity.status(HttpStatus.CREATED).cacheControl(CacheControl.noStore())
                .body(receipts.confirm(warehouseId, key, input, user));
    }

    @PostMapping(value = "/matches", consumes = MediaType.APPLICATION_JSON_VALUE)
    @RateLimit("suppliers_endpoint")
    public ResponseEntity<List<ProductMatch>> matches(@RequestParam UUID warehouseId, @RequestParam UUID supplierId,
            @Valid @RequestBody ReceivingMatchRequest input, @AuthenticationPrincipal CurrentUser user) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(receipts.match(warehouseId, supplierId, input.partNumbers(), user));
    }

    @GetMapping
    public ResponseEntity<History> list(@RequestParam UUID warehouseId, @RequestParam(defaultValue = "0") int page,
            @AuthenticationPrincipal CurrentUser user) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(receipts.list(warehouseId, page, user));
    }

    @GetMapping("/{id}")
    public ResponseEntity<SupplierReceipt> get(@RequestParam UUID warehouseId, @PathVariable UUID id,
            @AuthenticationPrincipal CurrentUser user) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(receipts.get(warehouseId, id, user));
    }

    @GetMapping("/{id}/source")
    @RateLimit("suppliers_endpoint")
    public ResponseEntity<byte[]> source(@RequestParam UUID warehouseId, @PathVariable UUID id,
            @AuthenticationPrincipal CurrentUser user) {
        var source = receipts.attachment(warehouseId, id, user);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).contentType(MediaType.APPLICATION_OCTET_STREAM)
                .headers(headers -> headers.setContentDisposition(ContentDisposition.attachment()
                        .filename(source.name(), StandardCharsets.UTF_8).build()))
                .body(source.bytes());
    }

    private Confirm readConfirmation(HttpServletRequest request) {
        if (request.getContentLengthLong() > MAX_REQUEST) throw exceededLimit();
        Confirm input;
        try {
            byte[] body = request.getInputStream().readNBytes(MAX_REQUEST + 1);
            if (body.length > MAX_REQUEST) throw exceededLimit();
            input = json.readerFor(Confirm.class).with(com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                    .readValue(body);
        } catch (IOException invalid) {
            throw invalidRequest();
        }
        if (input == null || !validator.validate(input).isEmpty()) throw invalidRequest();
        return input;
    }

    private static BusinessRuleException invalidRequest() {
        return new BusinessRuleException("Invalid supplier receipt data", "VALIDATION_FAILED");
    }

    private static BusinessRuleException exceededLimit() {
        return new BusinessRuleException("The source exceeds the upload limit", "RECEIVING_DOCUMENT_LIMIT");
    }
}
