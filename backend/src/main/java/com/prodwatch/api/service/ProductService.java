package com.prodwatch.api.service;

import java.math.BigDecimal;
import java.text.Normalizer;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Locale;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.regex.Pattern;

import com.prodwatch.api.dto.settings.CurrencyUnit;

import com.prodwatch.api.dto.PageResponse;
import com.prodwatch.api.dto.product.CatalogSort;
import com.prodwatch.api.dto.product.ProductBarcodeResponse;
import com.prodwatch.api.dto.product.ProductCreate;
import com.prodwatch.api.dto.product.ProductMeta;
import com.prodwatch.api.dto.product.ProductResponse;
import com.prodwatch.api.dto.product.ProductUpdate;
import com.prodwatch.api.dto.product.ProductUnits;
import com.prodwatch.api.dto.product.StockCurrencySummary;
import com.prodwatch.api.dto.product.SupplierPartInput;
import com.prodwatch.api.dto.product.SupplierPartReference;
import com.prodwatch.api.cache.RedisCacheKeys;
import com.prodwatch.api.cache.RedisCacheService;
import com.prodwatch.api.cache.RedisCacheTtls;
import com.prodwatch.api.entity.Product;
import com.prodwatch.api.entity.ProductBarcode.Kind;
import com.prodwatch.api.entity.ProductUnit;
import com.prodwatch.api.entity.Warehouse;
import com.prodwatch.api.error.BusinessRuleException;
import com.prodwatch.api.error.ResourceNotFoundException;
import com.prodwatch.api.repository.CatalogAllocationLock;
import com.prodwatch.api.repository.CatalogSearchRepository;
import com.prodwatch.api.repository.ProductRepository;
import com.prodwatch.api.repository.ProductSupplierReferenceRepository;
import com.prodwatch.api.repository.StockMovementRepository;
import com.prodwatch.api.repository.WarehouseRepository;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.security.TenantContext;

import org.hibernate.exception.ConstraintViolationException;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

@Service
public class ProductService {

    private static final BigDecimal CASE_LIMIT = BigDecimal.TEN.pow(9);
    private static final Pattern BARCODE = Pattern.compile("[!-~]{1,128}");
    private static final Pattern CATEGORY_WHITESPACE = Pattern.compile("\\p{IsWhite_Space}+");
    private static final String BARCODE_UNIQUE_CONSTRAINT = "product_barcodes_tenant_code_unique";
    private static final String SKU_UNIQUE_CONSTRAINT = "idx_products_ecosystem_sku";

    private final WarehouseAccess access;
    private final CatalogSearchRepository catalogSearch;
    private final CatalogAllocationLock allocationLock;
    private final ProductRepository productRepository;
    private final ProductSupplierReferenceRepository supplierReferences;
    private final StockMovementRepository stockMovementRepository;
    private final WarehouseRepository warehouseRepository;
    private final AuditService auditService;
    private final RedisCacheService cacheService;
    private final RedisCacheTtls cacheTtls;
    private final SettingsService settingsService;
    private final ProductTaxService taxes;

    public ProductService(
            WarehouseAccess access,
            CatalogSearchRepository catalogSearch,
            CatalogAllocationLock allocationLock,
            ProductRepository productRepository,
            ProductSupplierReferenceRepository supplierReferences,
            StockMovementRepository stockMovementRepository,
            WarehouseRepository warehouseRepository,
            AuditService auditService,
            RedisCacheService cacheService,
            RedisCacheTtls cacheTtls,
            SettingsService settingsService,
            ProductTaxService taxes) {
        this.access = access;
        this.catalogSearch = catalogSearch;
        this.allocationLock = allocationLock;
        this.productRepository = productRepository;
        this.supplierReferences = supplierReferences;
        this.stockMovementRepository = stockMovementRepository;
        this.warehouseRepository = warehouseRepository;
        this.auditService = auditService;
        this.cacheService = cacheService;
        this.cacheTtls = cacheTtls;
        this.settingsService = settingsService;
        this.taxes = taxes;
    }

    @Transactional(readOnly = true)
    public List<String> categories(CurrentUser user) {
        return productRepository.findCategories(TenantContext.requireEcosystemId(user));
    }

    @Transactional(readOnly = true)
    public List<ProductResponse> list(
            String category, String search, Boolean lowStock, UUID stockWarehouseId, CurrentUser user) {
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
        var scope = access.forUser(user);
        if (stockWarehouseId != null) scope.require(stockWarehouseId);
        String label = cleanCategory(category);
        List<Product> products;
        if (!label.isEmpty() && search != null && !search.isBlank()) {
            products = productRepository.findByCategoryAndNameContaining(ecosystemId, label, search);
        } else if (!label.isEmpty()) {
            products = productRepository.findByCategory(ecosystemId, label);
        } else if (search != null && !search.isBlank()) {
            products = productRepository.findByEcosystem_IdAndNameContainingIgnoreCase(ecosystemId, search);
        } else {
            products = productRepository.findAllByEcosystem_Id(ecosystemId);
        }
        var balances = access.balances(user, null);
        return products.stream().map(product -> toResponse(toMeta(product), stockWarehouseId, scope,
                        balances.getOrDefault(product.getId(), Map.of())))
                .filter(p -> !Boolean.TRUE.equals(lowStock) || ((scope.workspaceWide() || !scope.sites().isEmpty())
                        && p.stock().compareTo(BigDecimal.valueOf(p.lowStockThreshold())) <= 0)).toList();
    }

    @Transactional(readOnly = true)
    public List<StockCurrencySummary> stockSummary(CurrentUser user) {
        UUID tenant = TenantContext.requireEcosystemId(user);
        var scope = access.forUser(user);
        return catalogSearch.stockSummary(tenant, scope.workspaceWide(), scope.sites());
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public PageResponse<ProductResponse> search(String category, String search, boolean lowStock, UUID warehouseId,
            CatalogSort sort, int page, int size, CurrentUser user) {
        if (page < 0 || size < 1 || size > 100) {
            throw new BusinessRuleException("Page must be nonnegative and size must be between 1 and 100",
                    "INVENTORY_PAGE_INVALID");
        }
        UUID tenant = TenantContext.requireEcosystemId(user);
        var scope = access.forUser(user);
        if (warehouseId != null) scope.require(warehouseId);
        var ids = catalogSearch.search(tenant, scope.workspaceWide(), scope.sites(), warehouseId, search,
                cleanCategory(category), lowStock, sort, page, size);
        if (ids.content().isEmpty()) return new PageResponse<>(List.of(), page, size, ids.total());
        var balances = access.balancesForProducts(user, ids.content());
        var matchedReferences = catalogSearch.matchingSupplierReferences(tenant, ids.content(), search);
        var rows = new HashMap<UUID, ProductResponse>();
        for (var product : productRepository.fetchCatalogPage(tenant, ids.content())) {
            rows.put(product.getId(), toResponse(toMeta(product), warehouseId, scope,
                    balances.getOrDefault(product.getId(), Map.of()), null, matchedReferences.get(product.getId())));
        }
        return new PageResponse<>(ids.content().stream().map(rows::get).toList(), page, size, ids.total());
    }

    @Transactional(readOnly = true)
    public ProductResponse get(UUID id, CurrentUser user) {
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
        String cacheKey = RedisCacheKeys.productMeta(ecosystemId, id);
        ProductMeta meta = cacheService
                .cacheGet(cacheKey, ProductMeta.class)
                .filter(cached -> cached.units() != null)
                .orElseGet(() -> {
                    Product product = load(id, user);
                    ProductMeta loaded = toMeta(product);
                    cacheService.cacheSet(cacheKey, loaded, cacheTtls.productMeta());
                    return loaded;
                });
        return detailResponse(meta, ecosystemId, user);
    }

    @Transactional(readOnly = true)
    public Optional<UUID> findBySupplierPart(UUID supplierId, String partNumber, CurrentUser user) {
        // Supplier references are shared catalog metadata. The lookup returns no warehouse or stock information.
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
        requireSupplierText(partNumber, "Part number");
        return supplierReferences.findProductId(ecosystemId, supplierId, partNumber);
    }

    @Transactional(readOnly = true)
    public ProductBarcodeResponse getByBarcode(String barcode, UUID stockWarehouseId, CurrentUser user) {
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
        var scope = access.forUser(user);
        if (stockWarehouseId != null) scope.require(stockWarehouseId);
        if (barcode == null) {
            throw new BusinessRuleException("A barcode is required", "INVALID_BARCODE");
        }
        validateBarcode(barcode);
        Product product = productRepository.findByBarcode(ecosystemId, barcode)
                .orElseThrow(() -> new ResourceNotFoundException("Barcode not found"));
        Kind kind = barcode.equals(product.getBarcode(Kind.BASE)) ? Kind.BASE : Kind.CASE;
        BigDecimal baseUnitsPerScan = kind == Kind.BASE ? BigDecimal.ONE : product.getUnitsPerCase();
        if (baseUnitsPerScan == null) {
            throw new BusinessRuleException("Case barcode requires a case conversion",
                    "CASE_BARCODE_REQUIRES_CONVERSION");
        }
        return new ProductBarcodeResponse(toResponse(toMeta(product), stockWarehouseId, scope,
                access.balances(user, product.getId()).getOrDefault(product.getId(), Map.of())), kind, baseUnitsPerScan);
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public ProductResponse create(ProductCreate dto, CurrentUser user) {
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
        access.forUser(user).require(dto.warehouseId());
        requireName(dto.name());
        Warehouse warehouse = warehouseRepository
                .findByIdAndEcosystem_Id(dto.warehouseId(), ecosystemId)
                .orElseThrow(() -> new ResourceNotFoundException("Warehouse not found"));

        allocationLock.acquire(ecosystemId);
        String category = canonicalCategory(ecosystemId, dto.category());
        String currency = dto.priceCurrency() != null ? dto.priceCurrency()
                : Objects.requireNonNullElse(settingsService.forPricing(ecosystemId).baseCurrency(), "USD");
        validatePrice(dto.price(), currency);
        String sku = dto.sku() == null
                ? allocateSku(ecosystemId, dto.name(), category)
                : requireAvailableSku(ecosystemId, dto.sku());
        Product product = Product.create(
                dto.name(),
                sku,
                category,
                dto.price(),
                warehouse,
                dto.lowStockThreshold(),
                dto.images().toArray(String[]::new));
        product.setPriceCurrency(currency);
        if (dto.units() != null) {
            applyUnits(product, dto.units());
        }
        if (dto.tax() != null) {
            taxes.assign(product, dto.tax(), user);
        }
        product = save(product);
        if (dto.supplierReferences() != null) {
            replaceSupplierReferences(ecosystemId, product.getId(), dto.supplierReferences());
        }

        auditService.logAt(user.getUserId(), "PRODUCT_CREATED", "product", product.getId(), product.getSku(), product.getDefaultWarehouse().getId());
        return detailResponse(toMeta(product), ecosystemId, user);
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public ProductResponse update(UUID id, ProductUpdate dto, CurrentUser user) {
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
        if (dto.sku() != null || dto.category() != null || dto.supplierReferences() != null) {
            allocationLock.acquire(ecosystemId);
        }
        Product product = productRepository.findForUpdateByIdAndEcosystem_Id(id, ecosystemId)
                .orElseThrow(() -> new ResourceNotFoundException("Product not found"));

        var scope = access.forUser(user);
        scope.require(product.getDefaultWarehouse().getId());
        if (dto.warehouseId() != null) scope.require(dto.warehouseId());
        if (dto.sku() != null && !dto.sku().equals(product.getSku())) {
            if (dto.sku().isBlank()) {
                throw new BusinessRuleException("SKU must not be blank", "INVALID_SKU");
            }
            product.setSku(requireAvailableSku(ecosystemId, dto.sku()));
        }
        if (dto.name() != null) {
            requireName(dto.name());
            product.setName(dto.name());
        }
        if (dto.category() != null) {
            product.setCategory(canonicalCategory(ecosystemId, dto.category()));
        }
        String currency = Objects.requireNonNullElse(dto.priceCurrency(), product.getPriceCurrency());
        if (!currency.equals(product.getPriceCurrency()) && dto.price() == null) {
            throw new BusinessRuleException("Changing price currency requires an explicit price",
                    "PRODUCT_PRICE_REQUIRED");
        }
        if (dto.price() != null) {
            validatePrice(dto.price(), currency);
            product.setPriceCurrency(currency);
            product.setPrice(dto.price());
        }
        if (dto.warehouseId() != null) {
            Warehouse warehouse = warehouseRepository
                    .findByIdAndEcosystem_Id(dto.warehouseId(), ecosystemId)
                    .orElseThrow(() -> new ResourceNotFoundException("Warehouse not found"));
            product.setDefaultWarehouse(warehouse);
        }
        if (dto.lowStockThreshold() != null) {
            product.setLowStockThreshold(dto.lowStockThreshold());
        }
        if (dto.images() != null) {
            product.setImages(dto.images().toArray(String[]::new));
        }

        if (dto.units() != null) {
            if (dto.units().baseUnit() != product.getBaseUnit()) {
                throw new BusinessRuleException("A product's base unit is fixed after creation",
                    "PRODUCT_BASE_UNIT_FIXED");
            }
            applyUnits(product, dto.units());
        }
        if (dto.tax() != null) {
            taxes.assign(product, dto.tax(), user);
        }
        product = save(product);
        if (dto.supplierReferences() != null) {
            replaceSupplierReferences(ecosystemId, id, dto.supplierReferences());
        }
        auditService.logAt(user.getUserId(), "PRODUCT_UPDATED", "product", id, product.getSku(), product.getDefaultWarehouse().getId());
        evictProductMeta(ecosystemId, id);
        return detailResponse(toMeta(product), ecosystemId, user);
    }

    @Transactional
    public void delete(UUID id, CurrentUser user) {
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
        Product product = load(id, user);
        access.forUser(user).require(product.getDefaultWarehouse().getId());
        productRepository.delete(product);
        auditService.logAt(user.getUserId(), "PRODUCT_DELETED", "product", id, product.getSku(), product.getDefaultWarehouse().getId());
        evictProductMeta(ecosystemId, id);
    }

    Product load(UUID id, CurrentUser user) {
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
        return productRepository
                .findByIdAndEcosystem_Id(id, ecosystemId)
                .orElseThrow(() -> new ResourceNotFoundException("Product not found"));
    }

    private void applyUnits(Product product, ProductUnits units) {
        Integer precision = units.quantityPrecision();
        if (units.baseUnit() == null || precision == null || precision < 0 || precision > 3
                || (units.baseUnit() == ProductUnit.PIECE && precision != 0)) {
            throw new BusinessRuleException("Quantity precision must be 0 for pieces and between 0 and 3 for measured units",
                    "INVALID_PRODUCT_UNIT_PRECISION");
        }
        if (precision < product.getQuantityPrecision()
                && stockMovementRepository.hasMovementsExceedingPrecision(
                        product.getEcosystem().getId(), product.getId(), precision)) {
            throw new BusinessRuleException("New quantity precision cannot represent prior stock movements",
                    "PRODUCT_PRECISION_IN_USE");
        }
        BigDecimal unitsPerCase = units.unitsPerCase();
        if (unitsPerCase != null && (unitsPerCase.signum() <= 0 || unitsPerCase.compareTo(CASE_LIMIT) >= 0
                || unitsPerCase.stripTrailingZeros().scale() > precision)) {
            throw new BusinessRuleException("Case conversion must be positive, below 1000000000 and within quantity precision",
                    "INVALID_CASE_CONVERSION");
        }
        if (units.caseBarcode() != null && unitsPerCase == null) {
            throw new BusinessRuleException("Case barcode requires a case conversion", "CASE_BARCODE_REQUIRES_CONVERSION");
        }
        validateBarcode(units.baseBarcode());
        validateBarcode(units.caseBarcode());
        if (units.baseBarcode() != null && units.baseBarcode().equals(units.caseBarcode())) {
            throw new BusinessRuleException("Base and case barcodes must differ", "BARCODE_ALREADY_EXISTS");
        }
        product.setUnits(units.baseUnit(), precision, unitsPerCase, units.baseBarcode(), units.caseBarcode());
    }

    private void validateBarcode(String barcode) {
        if (barcode != null && !BARCODE.matcher(barcode).matches()) {
            throw new BusinessRuleException("Barcode must contain 1 to 128 printable ASCII characters without spaces",
                    "INVALID_BARCODE");
        }
    }

    private void replaceSupplierReferences(UUID ecosystemId, UUID productId, List<SupplierPartInput> input) {
        var resolved = new HashSet<SupplierPartReference>();
        for (var reference : input) {
            requireSupplierText(reference.supplierName(), "Supplier name");
            requireSupplierText(reference.partNumber(), "Part number");
            String name = reference.supplierName().strip();
            var part = supplierReferences.resolveSupplier(
                    ecosystemId, name, name.toLowerCase(Locale.ROOT), reference.partNumber());
            if (!resolved.add(part)) {
                throw new BusinessRuleException("Supplier and part number must be unique in the request",
                    "DUPLICATE_SUPPLIER_PART");
            }
            if (supplierReferences.findProductId(ecosystemId, part.supplierId(), part.partNumber())
                    .filter(id -> !id.equals(productId)).isPresent()) {
                throw new BusinessRuleException("Supplier part number already belongs to another product",
                    "SUPPLIER_PART_ALREADY_ASSIGNED");
            }
        }
        if (!resolved.equals(new HashSet<>(supplierReferences.findForProduct(ecosystemId, productId)))) {
            supplierReferences.replace(ecosystemId, productId, List.copyOf(resolved));
        }
    }

    private static void requireSupplierText(String value, String field) {
        if (value == null || value.isBlank() || value.length() > 128 || value.indexOf(0) >= 0) {
            throw new BusinessRuleException(field + " must contain 1 to 128 characters of nonblank text",
                    "INVALID_SUPPLIER_REFERENCE");
        }
    }

    private String canonicalCategory(UUID ecosystemId, String category) {
        String label = cleanCategory(category);
        if (label.isEmpty()) {
            throw new BusinessRuleException("Product category is required", "INVALID_PRODUCT_CATEGORY");
        }
        return productRepository.findCanonicalCategory(ecosystemId, label).orElse(label);
    }

    private static String cleanCategory(String category) {
        return category == null ? "" : CATEGORY_WHITESPACE.matcher(category).replaceAll(" ").trim();
    }

    private String requireAvailableSku(UUID ecosystemId, String sku) {
        if (productRepository.existsByEcosystem_IdAndSku(ecosystemId, sku)) {
            throw duplicateSku();
        }
        return sku;
    }

    private String allocateSku(UUID ecosystemId, String name, String category) {
        String prefix = limitSku(skuPart(category), 20);
        String item = skuPart(name);
        String stem = (prefix.isEmpty() ? "" : prefix + "-") + (item.isEmpty() ? "ITEM" : item);
        String candidate = limitSku(stem, ProductCreate.SKU_MAX_LENGTH);
        for (long number = 2; productRepository.existsByEcosystem_IdAndSku(ecosystemId, candidate); number++) {
            String suffix = "-" + number;
            candidate = limitSku(stem, ProductCreate.SKU_MAX_LENGTH - suffix.length()) + suffix;
        }
        return candidate;
    }

    private static String skuPart(String value) {
        return Normalizer.normalize(value, Normalizer.Form.NFKD).replaceAll("\\p{M}", "")
                .replaceAll("[^a-zA-Z0-9]+", "-").replaceAll("^-|-$", "").toUpperCase(Locale.ROOT);
    }

    private static String limitSku(String value, int limit) {
        return value.substring(0, Math.min(value.length(), limit)).replaceFirst("-$", "");
    }

    private static void requireName(String name) {
        if (name == null || name.isBlank()) {
            throw new BusinessRuleException("Product name is required", "INVALID_PRODUCT_NAME");
        }
    }

    private static BusinessRuleException duplicateSku() {
        return new BusinessRuleException("SKU already exists in this workspace. Enter a different SKU.",
                "SKU_ALREADY_EXISTS");
    }

    private Product save(Product product) {
        try {
            return productRepository.saveAndFlush(product);
        } catch (DataIntegrityViolationException ex) {
            if (ex.getCause() instanceof ConstraintViolationException violation && violation.getConstraintName() != null) {
                String constraint = violation.getConstraintName().toLowerCase(Locale.ROOT);
                if (constraint.contains(BARCODE_UNIQUE_CONSTRAINT)) {
                    throw new BusinessRuleException("Barcode already exists in this workspace", "BARCODE_ALREADY_EXISTS");
                }
                if (constraint.contains(SKU_UNIQUE_CONSTRAINT) || constraint.contains("products_ecosystem_sku_unique")) {
                    throw duplicateSku();
                }
                if ("products_purchase_order_precision_check".equals(constraint)) {
                    throw new BusinessRuleException("Precision cannot represent outstanding purchase quantities",
                            "INVALID_QUANTITY");
                }
            }
            throw ex;
        }
    }

    private void validatePrice(BigDecimal price, String currency) {
        int digits = CurrencyUnit.find(currency).minorUnits();
        if (price.compareTo(BigDecimal.TEN.pow(10)) >= 0) {
            throw new BusinessRuleException("Price must be below 10000000000", "PRODUCT_PRICE_TOO_LARGE");
        }
        if (price.stripTrailingZeros().scale() > digits) {
            throw new BusinessRuleException("Price exceeds supported precision for " + currency,
                    "PRODUCT_PRICE_PRECISION");
        }
    }

    private void evictProductMeta(UUID ecosystemId, UUID productId) {
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                cacheService.cacheDelete(RedisCacheKeys.productMeta(ecosystemId, productId));
            }
        });
    }

    private ProductMeta toMeta(Product product) {
        return new ProductMeta(
                product.getId(),
                product.getName(),
                product.getSku(),
                product.getCategory(),
                product.getPrice(),
                product.getPriceCurrency(),
                product.getDefaultWarehouse().getId(),
                product.getLowStockThreshold(),
                List.of(product.getImages()),
                new ProductUnits(product.getBaseUnit(), product.getQuantityPrecision(), product.getUnitsPerCase(),
                        product.getBarcode(Kind.BASE), product.getBarcode(Kind.CASE)), product.getTax());
    }

    private ProductResponse toResponse(ProductMeta meta, UUID stockWarehouseId, WarehouseAccess.Scope scope,
            Map<UUID, BigDecimal> balances) {
        return toResponse(meta, stockWarehouseId, scope, balances, null, null);
    }

    private ProductResponse detailResponse(ProductMeta meta, UUID ecosystemId, CurrentUser user) {
        return toResponse(meta, null, access.forUser(user), access.balances(user, meta.id()).getOrDefault(meta.id(), Map.of()),
                supplierReferences.findForProduct(ecosystemId, meta.id()), null);
    }

    private ProductResponse toResponse(ProductMeta meta, UUID stockWarehouseId, WarehouseAccess.Scope scope,
            Map<UUID, BigDecimal> balances, List<SupplierPartReference> references,
            List<SupplierPartReference> matchedReferences) {
        UUID defaultSite = scope.allows(meta.defaultWarehouseId()) ? meta.defaultWarehouseId() : null;
        BigDecimal stock = stockWarehouseId != null ? balances.getOrDefault(stockWarehouseId, BigDecimal.ZERO)
                : scope.workspaceWide() ? balances.getOrDefault(defaultSite, BigDecimal.ZERO)
                : balances.values().stream().reduce(BigDecimal.ZERO, BigDecimal::add);
        return new ProductResponse(
                meta.id(),
                meta.name(),
                meta.sku(),
                meta.category(),
                meta.price(),
                meta.priceCurrency(),
                stock,
                defaultSite,
                meta.lowStockThreshold(),
                meta.images(),
                meta.units(),
                balances, meta.tax(), references, matchedReferences);
    }
}
