package com.prodwatch.api.service;

import java.math.BigDecimal;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.prodwatch.api.dto.imports.OpeningPreviewRequest;
import com.prodwatch.api.dto.imports.OpeningPreviewRequest.Columns;
import com.prodwatch.api.dto.imports.OpeningPreviewResponse;
import com.prodwatch.api.dto.imports.OpeningPreviewResponse.Row;
import com.prodwatch.api.entity.AppRole;
import com.prodwatch.api.entity.Product;
import com.prodwatch.api.entity.ProductBarcode.Kind;
import com.prodwatch.api.entity.Warehouse;
import com.prodwatch.api.error.BusinessRuleException;
import com.prodwatch.api.repository.WarehouseRepository;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.security.RoleChecker;
import com.prodwatch.api.security.TenantContext;
import jakarta.persistence.EntityManager;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class OpeningImportPreview {
    private static final int MAX_ROWS = 5000;
    private static final Pattern DECIMAL = Pattern.compile("[0-9]{1,10}(?:\\.[0-9]{1,3})?");

    private final WarehouseAccess access;
    private final EntityManager entities;
    private final WarehouseRepository warehouses;
    private final ObjectMapper json;

    public OpeningImportPreview(WarehouseAccess access, EntityManager entities, WarehouseRepository warehouses, ObjectMapper json) {
        this.access = access;
        this.entities = entities;
        this.warehouses = warehouses;
        this.json = json;
    }

    @Transactional(readOnly = true)
    public OpeningPreviewResponse preview(OpeningPreviewRequest request, CurrentUser user) {
        RoleChecker.requireRole(user, AppRole.admin, AppRole.warehouse_manager, AppRole.warehouse_worker);
        UUID tenant = TenantContext.requireEcosystemId(user);
        Columns columns = request.columns() == null ? Columns.DEFAULT : request.columns();
        List<Source> source = parse(request.sheet(), columns, request.columns() != null);
        Catalog catalog = loadCatalog(source, tenant);
        Map<String, Warehouse> locations = new HashMap<>();
        var scope = access.forUser(user);
        for (Warehouse warehouse : warehouses.findAllByEcosystem_Id(tenant)) {
            if (scope.allows(warehouse.getId())) locations.put(warehouse.getId().toString(), warehouse);
        }
        List<Row> rows = source.stream().map(line -> resolve(line, catalog, locations)).toList();
        String identity = fingerprint(tenant, request.sheet(), columns, rows);
        return new OpeningPreviewResponse(identity, rows.stream().allMatch(row -> row.errors().isEmpty()), rows);
    }

    private static List<Source> parse(String sheet, Columns columns, boolean explicitMapping) {
        if (sheet == null || sheet.length() > 2_000_000) throw invalidSheet();
        String text = sheet.startsWith("\uFEFF") ? sheet.substring(1) : sheet;
        List<String> lines = text.lines().limit(MAX_ROWS + 2L).toList();
        if (lines.size() < 2 || lines.size() > MAX_ROWS + 1) throw invalidSheet();
        List<String> headers = Arrays.asList(lines.get(0).split("\t", -1));
        if (headers.contains("") || new HashSet<>(headers).size() != headers.size()) throw invalidSheet();
        int sku = index(headers, columns.sku());
        int barcode = index(headers, columns.barcode());
        int location = index(headers, columns.warehouseId());
        int unit = index(headers, columns.unit());
        int quantity = index(headers, columns.quantity());
        if (explicitMapping && ((columns.sku() != null && sku < 0) || (columns.barcode() != null && barcode < 0))) {
            throw invalidSheet();
        }
        if ((sku < 0 && barcode < 0) || location < 0 || unit < 0 || quantity < 0) throw invalidSheet();
        List<Integer> mapped = List.of(sku, barcode, location, unit, quantity).stream().filter(i -> i >= 0).toList();
        if (new HashSet<>(mapped).size() != mapped.size()) throw invalidSheet();
        List<Source> source = new ArrayList<>();
        for (int i = 1; i < lines.size(); i++) {
            String line = lines.get(i);
            if (line.isEmpty()) continue;
            String[] cells = line.split("\t", -1);
            source.add(new Source(i + 1, cell(cells, sku), cell(cells, barcode), cell(cells, location),
                    cell(cells, unit), cell(cells, quantity), cells.length != headers.size()));
        }
        if (source.isEmpty()) throw invalidSheet();
        return source;
    }

    private static int index(List<String> headers, String name) {
        return name == null ? -1 : headers.indexOf(name);
    }

    private static String cell(String[] cells, int index) {
        return index >= 0 && index < cells.length ? cells[index] : "";
    }

    private static BusinessRuleException invalidSheet() {
        return new BusinessRuleException("Opening sheet or column mapping is invalid", "INVALID_OPENING_SHEET");
    }

    private Catalog loadCatalog(List<Source> source, UUID tenant) {
        Set<String> skus = new HashSet<>();
        Set<String> codes = new HashSet<>();
        for (Source line : source) {
            if (!line.sku().isEmpty()) skus.add(line.sku());
            if (!line.barcode().isEmpty()) codes.add(line.barcode());
        }
        Catalog catalog = new Catalog(new HashMap<>(), new HashMap<>());
        if (!skus.isEmpty()) {
            for (Product p : entities.createQuery("""
                    select p from Product p left join fetch p.barcodes
                    where p.ecosystem.id = :tenant and p.sku in :skus
                    """, Product.class).setParameter("tenant", tenant).setParameter("skus", skus).getResultList()) {
                catalog.skus().put(p.getSku(), p);
            }
        }
        if (!codes.isEmpty()) {
            for (Product p : entities.createQuery("""
                    select p from Product p left join fetch p.barcodes
                    where p.ecosystem.id = :tenant and p.id in
                    (select c.id from Product c join c.barcodes b where b.ecosystemId = :tenant and b.barcode in :codes)
                    """, Product.class).setParameter("tenant", tenant).setParameter("codes", codes).getResultList()) {
                for (Kind kind : Kind.values()) {
                    String code = p.getBarcode(kind);
                    if (code != null) catalog.codes().put(code, p);
                }
            }
        }
        return catalog;
    }

    private static Row resolve(Source line, Catalog catalog, Map<String, Warehouse> locations) {
        List<String> errors = new ArrayList<>();
        if (line.badWidth()) errors.add("COLUMN_COUNT");
        Product sku = catalog.skus().get(line.sku());
        Product barcode = catalog.codes().get(line.barcode());
        Product product = sku != null ? sku : barcode;
        if (line.sku().isEmpty() && line.barcode().isEmpty()) errors.add("PRODUCT_REQUIRED");
        if (!line.sku().isEmpty() && sku == null) errors.add("UNKNOWN_SKU");
        if (!line.barcode().isEmpty() && barcode == null) errors.add("UNKNOWN_BARCODE");
        if (sku != null && barcode != null && !sku.getId().equals(barcode.getId())) errors.add("PRODUCT_MISMATCH");
        Warehouse location = locations.get(line.warehouse());
        if (location == null) errors.add("UNKNOWN_WAREHOUSE");
        BigDecimal quantity = DECIMAL.matcher(line.quantity()).matches() ? new BigDecimal(line.quantity()) : null;
        boolean cases = "CASE".equals(line.unit());
        if (quantity == null || quantity.signum() <= 0 || (cases && quantity.stripTrailingZeros().scale() > 0)) {
            errors.add("INVALID_QUANTITY");
        }
        if (product != null) {
            if (!(cases ? product.getUnitsPerCase() != null : product.getBaseUnit().name().equals(line.unit()))) {
                errors.add("INVALID_UNIT");
            } else if (barcode != null && !line.barcode().equals(barcode.getBarcode(cases ? Kind.CASE : Kind.BASE))) {
                errors.add("BARCODE_UNIT_MISMATCH");
            }
        }
        BigDecimal base = null;
        if (errors.isEmpty()) {
            try {
                base = StockQuantity.validate(product, cases ? quantity.multiply(product.getUnitsPerCase()) : quantity);
            } catch (BusinessRuleException e) {
                errors.add("INVALID_QUANTITY");
            }
        }
        return new Row(line.number(), line.sku(), line.barcode(), line.warehouse(), line.unit(), line.quantity(),
                product == null ? null : product.getId(), product == null ? null : product.getSku(),
                location == null ? null : location.getId(), location == null ? null : location.getName(),
                product == null ? null : product.getBaseUnit(), base, List.copyOf(errors));
    }

    private String fingerprint(UUID tenant, String sheet, Columns columns, List<Row> rows) {
        try {
            byte[] snapshot = json.writeValueAsBytes(List.of("opening-preview-v1", tenant, sheet, columns, rows));
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(snapshot));
        } catch (NoSuchAlgorithmException | JsonProcessingException e) {
            throw new IllegalStateException("Cannot identify opening sheet preview", e);
        }
    }

    private record Source(int number, String sku, String barcode, String warehouse, String unit, String quantity,
            boolean badWidth) {}
    private record Catalog(Map<String, Product> skus, Map<String, Product> codes) {}
}
