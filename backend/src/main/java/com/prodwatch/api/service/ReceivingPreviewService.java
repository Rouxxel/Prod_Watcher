package com.prodwatch.api.service;

import java.io.IOException;
import java.io.InputStream;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import com.prodwatch.api.error.BusinessRuleException;
import com.prodwatch.api.error.ResourceNotFoundException;
import com.prodwatch.api.dto.purchasing.PurchaseOrder;
import com.prodwatch.api.entity.AppRole;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.security.RoleChecker;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.io.MemoryUsageSetting;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.text.PDFTextStripper;
import org.springframework.stereotype.Service;

@Service
public class ReceivingPreviewService {
    private static final int MAX_BYTES = 1024 * 1024;
    private static final int STREAM_CACHE_BYTES = 8 * MAX_BYTES;
    private static final int MAX_PAGES = 10;
    private static final int MAX_TEXT = 64 * 1024;

    private final SupplierService suppliers;
    private final ProductService products;
    private final PurchaseOrderService orders;

    public ReceivingPreviewService(SupplierService suppliers, ProductService products, PurchaseOrderService orders) {
        this.suppliers = suppliers;
        this.products = products;
        this.orders = orders;
    }

    public Map<String, UUID> match(UUID supplierId, UUID site, UUID orderId, List<String> partNumbers, CurrentUser actor) {
        var order = requireSourceScope(supplierId, site, orderId, actor);
        Map<String, UUID> matches = new LinkedHashMap<>();
        if (order == null) {
            partNumbers.stream().distinct().forEach(code -> products.findBySupplierPart(supplierId, code, actor)
                    .ifPresent(productId -> matches.put(code, productId)));
        } else {
            for (var line : order.lines()) {
                if (partNumbers.contains(line.partNumber())) matches.put(line.partNumber(), line.productId());
            }
        }
        return matches;
    }

    public String extractPdf(UUID supplierId, UUID site, UUID orderId, InputStream input, CurrentUser actor) {
        requireSourceScope(supplierId, site, orderId, actor);
        try {
            byte[] bytes = input.readNBytes(MAX_BYTES + 1);
            if (bytes.length > MAX_BYTES) throw exceededLimit();
            if (bytes.length < 5 || !new String(bytes, 0, 5, StandardCharsets.US_ASCII).equals("%PDF-")) {
                throw unreadable();
            }
            var memory = MemoryUsageSetting.setupMainMemoryOnly(STREAM_CACHE_BYTES);
            try (PDDocument document = Loader.loadPDF(bytes, "", null, null, memory.streamCache)) {
                if (document.isEncrypted()) throw unreadable();
                if (document.getNumberOfPages() > MAX_PAGES) throw exceededLimit();
                var extractor = new PDFTextStripper();
                extractor.setSortByPosition(true);
                extractor.setWordSeparator("\t");
                extractor.setLineSeparator("\n");
                extractor.setPageEnd("\n");
                var text = new BoundedText();
                extractor.writeText(document, text);
                String result = text.value.toString();
                if (result.isBlank()) throw unreadable();
                // Some generators write literal spaces between columns instead of positioning word groups.
                return result.replaceAll(" {2,}", "\t");
            }
        } catch (IOException ignored) {
            throw unreadable();
        }
    }

    private PurchaseOrder requireSourceScope(UUID supplierId, UUID site, UUID orderId, CurrentUser actor) {
        if (site != null && orderId != null) {
            RoleChecker.requireRole(actor, AppRole.admin, AppRole.warehouse_manager, AppRole.warehouse_worker);
            var order = orders.get(site, orderId, actor);
            if (!order.order().supplierId().equals(supplierId) || order.order().status() != PurchaseOrder.Status.ORDERED) {
                throw openOrderNotFound();
            }
            return order;
        }
        if (site != null || orderId != null) throw openOrderNotFound();
        if (suppliers.get(supplierId, actor).archivedAt() != null) {
            throw new BusinessRuleException("Supplier is archived", "SUPPLIER_ARCHIVED");
        }
        return null;
    }

    private static ResourceNotFoundException openOrderNotFound() {
        return new ResourceNotFoundException("Open purchase order not found", "OPEN_PURCHASE_ORDER_NOT_FOUND");
    }

    private static BusinessRuleException exceededLimit() {
        return new BusinessRuleException("The document exceeds the preview limits", "RECEIVING_DOCUMENT_LIMIT");
    }

    private static BusinessRuleException unreadable() {
        return new BusinessRuleException("No readable PDF text was available", "RECEIVING_DOCUMENT_UNREADABLE");
    }

    private static final class BoundedText extends Writer {
        private final StringBuilder value = new StringBuilder();

        @Override
        public void write(char[] buffer, int offset, int length) {
            if (value.length() + length > MAX_TEXT) throw exceededLimit();
            value.append(buffer, offset, length);
        }

        @Override
        public void flush() {}

        @Override
        public void close() {}
    }
}
