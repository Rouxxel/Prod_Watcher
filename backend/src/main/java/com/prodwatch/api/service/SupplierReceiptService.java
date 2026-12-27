package com.prodwatch.api.service;

import java.math.BigDecimal;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.text.Normalizer;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

import com.prodwatch.api.dto.movement.StockMovementCreate;
import com.prodwatch.api.dto.purchasing.PurchaseOrder;
import com.prodwatch.api.dto.purchasing.SupplierReceipt;
import com.prodwatch.api.dto.purchasing.SupplierReceipt.*;
import com.prodwatch.api.dto.settings.CurrencyUnit;
import com.prodwatch.api.entity.AppRole;
import com.prodwatch.api.entity.Product;
import com.prodwatch.api.entity.StockMovementType;
import com.prodwatch.api.error.BusinessRuleException;
import com.prodwatch.api.error.ResourceNotFoundException;
import com.prodwatch.api.repository.CatalogAllocationLock;
import com.prodwatch.api.repository.InventoryCostPosting.Inbound;
import com.prodwatch.api.repository.ProductRepository;
import com.prodwatch.api.repository.PurchaseOrderRepository;
import com.prodwatch.api.repository.SupplierReceiptRepository;
import com.prodwatch.api.repository.SupplierReceiptRepository.Attachment;
import com.prodwatch.api.repository.SupplierRepository;
import com.prodwatch.api.repository.WarehouseRepository;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.security.RoleChecker;
import com.prodwatch.api.security.TenantContext;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class SupplierReceiptService {
    private static final int MIB = 1024 * 1024;

    private final SupplierReceiptRepository receipts;
    private final PurchaseOrderRepository orders;
    private final SupplierRepository suppliers;
    private final ProductRepository products;
    private final ProductService catalog;
    private final WarehouseRepository warehouses;
    private final WarehouseAccess access;
    private final CatalogAllocationLock catalogLock;
    private final PostingOperations operations;
    private final StockMovementService movements;
    private final AuditService audit;

    public SupplierReceiptService(SupplierReceiptRepository receipts, PurchaseOrderRepository orders,
            SupplierRepository suppliers, ProductRepository products, ProductService catalog,
            WarehouseRepository warehouses, WarehouseAccess access, CatalogAllocationLock catalogLock,
            PostingOperations operations, StockMovementService movements, AuditService audit) {
        this.receipts = receipts;
        this.orders = orders;
        this.suppliers = suppliers;
        this.products = products;
        this.catalog = catalog;
        this.warehouses = warehouses;
        this.access = access;
        this.catalogLock = catalogLock;
        this.operations = operations;
        this.movements = movements;
        this.audit = audit;
    }

    public record History(List<Summary> content, boolean hasNext) {}

    @Transactional(readOnly = true)
    public History list(UUID site, int page, CurrentUser user) {
        UUID tenant = readScope(site, user);
        if (page < 0) throw new BusinessRuleException("Invalid page", "VALIDATION_FAILED");
        List<Summary> items = receipts.list(tenant, site, page);
        return new History(items.stream().limit(25).toList(), items.size() > 25);
    }

    @Transactional(readOnly = true)
    public SupplierReceipt get(UUID site, UUID id, CurrentUser user) {
        return detail(readScope(site, user), site, id);
    }

    @Transactional(readOnly = true)
    public Attachment attachment(UUID site, UUID id, CurrentUser user) {
        return receipts.attachment(readScope(site, user), site, id).orElseThrow(SupplierReceiptService::notFound);
    }

    @Transactional(readOnly = true)
    public List<ProductMatch> match(UUID site, UUID supplier, List<String> partNumbers, CurrentUser user) {
        UUID tenant = requireWritableWarehouse(site, user);
        validateText(partNumbers.toArray(String[]::new));
        return receipts.match(tenant, supplier, partNumbers);
    }

    private record Operation(UUID site, UUID supplier, UUID order, DocumentKind kind, String reference,
            String date, String name, String digest, List<ActualLine> lines) {}

    @Transactional
    public SupplierReceipt confirm(UUID site, UUID key, Confirm input, CurrentUser user) {
        UUID tenant = requireWritableWarehouse(site, user);
        validateSource(input);
        validateText(input.documentReference(), input.documentDate());
        String sourceDigest = digest(input.sourceBytes());
        List<ActualLine> lines = input.lines().stream().sorted(Comparator.comparing(ActualLine::productId)).toList();
        if (lines.stream().map(ActualLine::productId).distinct().count() != lines.size()) {
            throw new BusinessRuleException("A product can appear only once in a receipt", "SUPPLIER_RECEIPT_DUPLICATE_LINE");
        }
        var identity = new Operation(site, input.supplierId(), input.orderId(), input.documentKind(),
                input.documentReference().strip(), input.documentDate(), input.sourceName(), sourceDigest, lines);
        return operations.execute(key, "supplier-receipt", identity, user, SupplierReceipt.class,
                saved -> requireWritableWarehouse(saved.receipt().warehouseId(), user),
                () -> post(tenant, site, input, sourceDigest, lines, user));
    }

    private SupplierReceipt post(UUID tenant, UUID site, Confirm input, String sourceDigest,
            List<ActualLine> lines, CurrentUser user) {
        Map<UUID, PurchaseOrder.Line> orderLines = lockOrder(tenant, site, input);
        // Archive, exact reference replacement and order confirmation share this catalog lock.
        catalogLock.acquire(tenant);
        var supplier = suppliers.findById(tenant, input.supplierId())
                .orElseThrow(() -> new ResourceNotFoundException("Supplier not found"));
        if (input.orderId() == null && supplier.archivedAt() != null) {
            throw new BusinessRuleException("Supplier is archived", "SUPPLIER_ARCHIVED");
        }

        UUID id = UUID.randomUUID();
        String referenceKey = Normalizer.normalize(input.documentReference().strip(), Normalizer.Form.NFKC)
                .toLowerCase(Locale.ROOT);
        // A conflicting upload waits for the first transaction; the unique keys survive process restarts.
        if (!receipts.insert(tenant, site, id, user.getUserId(), supplier.name(), input, referenceKey, sourceDigest)) {
            throw new BusinessRuleException("A receipt already exists for this source or document reference",
                    "SUPPLIER_RECEIPT_DUPLICATE_DOCUMENT");
        }
        List<Line> posted = lines.stream()
                .map(line -> postLine(tenant, site, id, input, supplier.name(), orderLines, line, user)).toList();
        receipts.insertLines(tenant, id, input.orderId(), posted);
        if (input.orderId() != null) orders.receive(tenant, input.orderId(), posted);

        String details = supplier.name() + " · " + input.documentReference().strip() + " · "
                + posted.stream().map(line -> line.partNumber() + " × " + line.confirmedQty().stripTrailingZeros().toPlainString()
                        + " " + line.baseUnit() + " (" + line.movementId() + ")").collect(Collectors.joining(", "));
        audit.logAt(user.getUserId(), "SUPPLIER_RECEIPT_CONFIRMED", "supplier_receipt", id, details, site);
        return detail(tenant, site, id);
    }

    private Map<UUID, PurchaseOrder.Line> lockOrder(UUID tenant, UUID site, Confirm input) {
        if (input.orderId() == null) return Map.of();
        var order = orders.find(tenant, site, input.orderId(), true)
                .filter(value -> value.supplierId().equals(input.supplierId()))
                .orElseThrow(() -> new ResourceNotFoundException("Purchase order not found"));
        if (order.status() != PurchaseOrder.Status.ORDERED) throw orderChanged();
        return orders.lines(tenant, order).stream().collect(Collectors.toMap(PurchaseOrder.Line::id, Function.identity()));
    }

    private Line postLine(UUID tenant, UUID site, UUID id, Confirm input, String supplierName,
            Map<UUID, PurchaseOrder.Line> orderLines, ActualLine line, CurrentUser user) {
        validateText(line.partNumber(), line.lotCode());
        if (line.lotCode() != null && line.lotCode().isBlank()) {
            throw new BusinessRuleException("A supplied lot code cannot be blank", "VALIDATION_FAILED");
        }
        Inbound cost = reviewedCost(line);
        Product product = products.findForUpdateByIdAndEcosystem_Id(line.productId(), tenant)
                .orElseThrow(SupplierReceiptService::invalidReference);
        BigDecimal quantity = StockQuantity.validate(product, line.quantity());
        if (input.orderId() == null) {
            if (line.orderLineId() != null || catalog.findBySupplierPart(input.supplierId(), line.partNumber(), user)
                    .filter(line.productId()::equals).isEmpty()) throw invalidReference();
        } else {
            if (line.orderLineId() == null) throw invalidReference();
            var ordered = orderLines.get(line.orderLineId());
            if (ordered == null || !ordered.productId().equals(line.productId())
                    || !ordered.partNumber().equals(line.partNumber()) || ordered.baseUnit() != product.getBaseUnit()) {
                throw invalidReference();
            }
            if (quantity.compareTo(ordered.remainingQty()) > 0
                    || quantity.stripTrailingZeros().scale() > ordered.quantityPrecision()) throw orderChanged();
        }
        var movement = movements.create(new StockMovementCreate(StockMovementType.IN, line.productId(), quantity,
                null, site, supplierName, null, "Supplier receipt " + id), user, cost);
        return new Line(product.getId(), product.getName(), line.partNumber(), product.getBaseUnit(), quantity,
                line.orderLineId(), movement.id(), line.unitCost(), line.costCurrency(),
                line.lotCode(), line.expiryDate());
    }

    private static Inbound reviewedCost(ActualLine line) {
        var amount = line.unitCost();
        String currency = line.costCurrency();
        if (amount == null && currency == null) return null;
        if (amount == null || currency == null || CurrencyUnit.find(currency) == null || amount.signum() < 0
                || amount.compareTo(BigDecimal.TEN.pow(12)) >= 0 || amount.stripTrailingZeros().scale() > 6) {
            throw new BusinessRuleException("Enter a valid cost and currency per base stock unit",
                    "SUPPLIER_RECEIPT_COST");
        }
        return Inbound.purchase(amount.stripTrailingZeros(), currency);
    }

    private SupplierReceipt detail(UUID tenant, UUID site, UUID id) {
        Summary summary = receipts.find(tenant, site, id).orElseThrow(SupplierReceiptService::notFound);
        return new SupplierReceipt(summary, receipts.lines(tenant, id));
    }

    private UUID readScope(UUID site, CurrentUser user) {
        RoleChecker.requireRole(user, AppRole.admin, AppRole.warehouse_manager, AppRole.warehouse_worker, AppRole.inspector);
        return requireWarehouse(site, user);
    }

    public UUID requireWritableWarehouse(UUID site, CurrentUser user) {
        RoleChecker.requireRole(user, AppRole.admin, AppRole.warehouse_manager, AppRole.warehouse_worker);
        return requireWarehouse(site, user);
    }

    private UUID requireWarehouse(UUID site, CurrentUser user) {
        UUID tenant = TenantContext.requireEcosystemId(user);
        access.forUser(user).require(site);
        if (!warehouses.existsByIdAndEcosystem_Id(site, tenant)) throw new ResourceNotFoundException("Warehouse not found");
        return tenant;
    }

    private static void validateText(String... fields) {
        for (String field : fields) {
            if (field != null && field.chars().anyMatch(Character::isISOControl)) {
                throw new BusinessRuleException("Unexpected control character", "VALIDATION_FAILED");
            }
        }
    }

    private static void validateSource(Confirm input) {
        String name = input.sourceName().toLowerCase(Locale.ROOT);
        byte[] bytes = input.sourceBytes();
        validateText(name);
        int dot = name.lastIndexOf('.');
        String extension = dot > 0 ? name.substring(dot + 1) : "";
        if (name.contains("/") || name.contains("\\") || bytes.length == 0) throw invalidSource();
        int limit = switch (extension) {
            case "png", "jpg", "jpeg", "webp" -> 8 * MIB;
            default -> MIB;
        };
        if (bytes.length > limit) {
            throw new BusinessRuleException("The source exceeds the upload limit", "RECEIVING_DOCUMENT_LIMIT");
        }
        boolean valid = switch (extension) {
            case "pdf" -> startsWith(bytes, 0, "%PDF-");
            case "png" -> startsWith(bytes, 0, "\u0089PNG\r\n\u001a\n");
            case "jpg", "jpeg" -> startsWith(bytes, 0, "\u00ff\u00d8\u00ff");
            case "webp" -> startsWith(bytes, 0, "RIFF") && startsWith(bytes, 8, "WEBP");
            case "csv", "tsv" -> structuredText(bytes);
            default -> false;
        };
        if (!valid) throw invalidSource();
    }

    private static boolean startsWith(byte[] bytes, int offset, String prefix) {
        if (bytes.length < offset + prefix.length()) return false;
        for (int i = 0; i < prefix.length(); i++) {
            if ((bytes[offset + i] & 0xff) != prefix.charAt(i)) return false;
        }
        return true;
    }

    private static boolean structuredText(byte[] bytes) {
        try {
            return StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).chars().noneMatch(value -> value == 0);
        } catch (CharacterCodingException invalid) {
            return false;
        }
    }

    private static String digest(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("Cannot identify attachment", e);
        }
    }

    private static BusinessRuleException invalidSource() {
        return new BusinessRuleException("The original source file is missing or unsupported", "SUPPLIER_RECEIPT_SOURCE");
    }

    private static BusinessRuleException invalidReference() {
        return new BusinessRuleException("The line does not match the supplier or order", "SUPPLIER_RECEIPT_REFERENCE");
    }

    private static BusinessRuleException orderChanged() {
        return new BusinessRuleException("The purchase order no longer has the requested open balance",
                "SUPPLIER_RECEIPT_ORDER_BALANCE");
    }

    private static ResourceNotFoundException notFound() {
        return new ResourceNotFoundException("Supplier receipt not found", "SUPPLIER_RECEIPT_NOT_FOUND");
    }
}
