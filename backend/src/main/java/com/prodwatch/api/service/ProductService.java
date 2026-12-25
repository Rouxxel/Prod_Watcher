package com.prodwatch.api.service;

import java.math.BigDecimal;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Locale;
import java.util.Objects;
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
import com.prodwatch.api.cache.RedisCacheKeys;
import com.prodwatch.api.cache.RedisCacheService;
import com.prodwatch.api.cache.RedisCacheTtls;
import com.prodwatch.api.entity.Product;
import com.prodwatch.api.entity.ProductBarcode.Kind;
import com.prodwatch.api.entity.ProductUnit;
import com.prodwatch.api.entity.Warehouse;
import com.prodwatch.api.error.BusinessRuleException;
import com.prodwatch.api.error.ResourceNotFoundException;
import com.prodwatch.api.repository.CatalogSearchRepository;
import com.prodwatch.api.repository.ProductRepository;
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
    private static final String BARCODE_UNIQUE_CONSTRAINT = "product_barcodes_tenant_code_unique";

    private final WarehouseAccess access;
    private final CatalogSearchRepository catalogSearch;
    private final ProductRepository productRepository;
    private final StockMovementRepository stockMovementRepository;
    private final WarehouseRepository warehouseRepository;
    private final AuditService auditService;
    private final RedisCacheService cacheService;
    private final RedisCacheTtls cacheTtls;
    private final SettingsService settingsService;

    public ProductService(
            WarehouseAccess access,
            CatalogSearchRepository catalogSearch,
            ProductRepository productRepository,
            StockMovementRepository stockMovementRepository,
            WarehouseRepository warehouseRepository,
            AuditService auditService,
            RedisCacheService cacheService,
            RedisCacheTtls cacheTtls,
            SettingsService settingsService) {
        this.access = access;
        this.catalogSearch = catalogSearch;
        this.productRepository = productRepository;
        this.stockMovementRepository = stockMovementRepository;
        this.warehouseRepository = warehouseRepository;
        this.auditService = auditService;
        this.cacheService = cacheService;
        this.cacheTtls = cacheTtls;
        this.settingsService = settingsService;
    }

    @Transactional(readOnly = true)
    public List<ProductResponse> list(
            String category, String search, Boolean lowStock, UUID stockWarehouseId, CurrentUser user) {
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
        var scope = access.forUser(user);
        if (stockWarehouseId != null) scope.require(stockWarehouseId);
        List<Product> products;
        if (category != null && !category.isBlank() && search != null && !search.isBlank()) {
            products = productRepository.findByEcosystem_IdAndCategoryIgnoreCaseAndNameContainingIgnoreCase(
                    ecosystemId, category, search);
        } else if (category != null && !category.isBlank()) {
            products = productRepository.findByEcosystem_IdAndCategoryIgnoreCase(ecosystemId, category);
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

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public PageResponse<ProductResponse> search(String category, String search, boolean lowStock, UUID warehouseId,
            CatalogSort sort, int page, int size, CurrentUser user) {
        if (page < 0 || size < 1 || size > 100) {
            throw new BusinessRuleException("Page must be nonnegative and size must be between 1 and 100");
        }
        UUID tenant = TenantContext.requireEcosystemId(user);
        var scope = access.forUser(user);
        if (warehouseId != null) scope.require(warehouseId);
        var ids = catalogSearch.search(tenant, scope.workspaceWide(), scope.sites(), warehouseId, search, category,
                lowStock, sort, page, size);
        if (ids.content().isEmpty()) return new PageResponse<>(List.of(), page, size, ids.total());
        var balances = access.balancesForProducts(user, ids.content());
        var rows = new HashMap<UUID, ProductResponse>();
        for (var product : productRepository.fetchCatalogPage(tenant, ids.content())) {
            rows.put(product.getId(), toResponse(toMeta(product), warehouseId, scope,
                    balances.getOrDefault(product.getId(), Map.of())));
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
        return toResponse(meta, null, access.forUser(user), access.balances(user, id).getOrDefault(id, Map.of()));
    }

    @Transactional(readOnly = true)
    public ProductBarcodeResponse getByBarcode(String barcode, UUID stockWarehouseId, CurrentUser user) {
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
        var scope = access.forUser(user);
        if (stockWarehouseId != null) scope.require(stockWarehouseId);
        if (barcode == null) {
            throw new BusinessRuleException("A barcode is required");
        }
        validateBarcode(barcode);
        Product product = productRepository.findByBarcode(ecosystemId, barcode)
                .orElseThrow(() -> new ResourceNotFoundException("Barcode not found"));
        Kind kind = barcode.equals(product.getBarcode(Kind.BASE)) ? Kind.BASE : Kind.CASE;
        BigDecimal baseUnitsPerScan = kind == Kind.BASE ? BigDecimal.ONE : product.getUnitsPerCase();
        if (baseUnitsPerScan == null) {
            throw new BusinessRuleException("Case barcode requires a case conversion");
        }
        return new ProductBarcodeResponse(toResponse(toMeta(product), stockWarehouseId, scope,
                access.balances(user, product.getId()).getOrDefault(product.getId(), Map.of())), kind, baseUnitsPerScan);
    }

    @Transactional
    public ProductResponse create(ProductCreate dto, CurrentUser user) {
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
        access.forUser(user).require(dto.warehouseId());
        if (productRepository.existsByEcosystem_IdAndSku(ecosystemId, dto.sku())) {
            throw new BusinessRuleException("SKU already exists");
        }
        Warehouse warehouse = warehouseRepository
                .findByIdAndEcosystem_Id(dto.warehouseId(), ecosystemId)
                .orElseThrow(() -> new ResourceNotFoundException("Warehouse not found"));

        String currency = dto.priceCurrency() != null ? dto.priceCurrency()
                : Objects.requireNonNullElse(settingsService.forPricing(ecosystemId).baseCurrency(), "USD");
        validatePrice(dto.price(), currency);
        Product product = Product.create(
                dto.name(),
                dto.sku(),
                dto.category(),
                dto.price(),
                warehouse,
                dto.lowStockThreshold(),
                dto.images().toArray(String[]::new));
        product.setPriceCurrency(currency);
        if (dto.units() != null) {
            applyUnits(product, dto.units());
        }
        product = save(product);

        auditService.logAt(user.getUserId(), "PRODUCT_CREATED", "product", product.getId(), product.getSku(), product.getDefaultWarehouse().getId());
        return toResponse(toMeta(product), null, access.forUser(user),
                access.balances(user, product.getId()).getOrDefault(product.getId(), Map.of()));
    }

    @Transactional
    public ProductResponse update(UUID id, ProductUpdate dto, CurrentUser user) {
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
        Product product = productRepository.findForUpdateByIdAndEcosystem_Id(id, ecosystemId)
                .orElseThrow(() -> new ResourceNotFoundException("Product not found"));

        var scope = access.forUser(user);
        scope.require(product.getDefaultWarehouse().getId());
        if (dto.warehouseId() != null) scope.require(dto.warehouseId());
        if (dto.sku() != null && !dto.sku().equals(product.getSku())) {
            if (productRepository.existsByEcosystem_IdAndSku(ecosystemId, dto.sku())) {
                throw new BusinessRuleException("SKU already exists");
            }
            product.setSku(dto.sku());
        }
        if (dto.name() != null) {
            product.setName(dto.name());
        }
        if (dto.category() != null) {
            product.setCategory(dto.category());
        }
        String currency = Objects.requireNonNullElse(dto.priceCurrency(), product.getPriceCurrency());
        if (!currency.equals(product.getPriceCurrency()) && dto.price() == null) {
            throw new BusinessRuleException("Changing price currency requires an explicit price");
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
                throw new BusinessRuleException("A product's base unit is fixed after creation");
            }
            applyUnits(product, dto.units());
        }
        product = save(product);
        auditService.logAt(user.getUserId(), "PRODUCT_UPDATED", "product", id, product.getSku(), product.getDefaultWarehouse().getId());
        evictProductMeta(ecosystemId, id);
        return toResponse(toMeta(product), null, access.forUser(user),
                access.balances(user, product.getId()).getOrDefault(product.getId(), Map.of()));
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
            throw new BusinessRuleException("Quantity precision must be 0 for pieces and between 0 and 3 for measured units");
        }
        if (precision < product.getQuantityPrecision()
                && stockMovementRepository.hasMovementsExceedingPrecision(
                        product.getEcosystem().getId(), product.getId(), precision)) {
            throw new BusinessRuleException("New quantity precision cannot represent prior stock movements");
        }
        BigDecimal unitsPerCase = units.unitsPerCase();
        if (unitsPerCase != null && (unitsPerCase.signum() <= 0 || unitsPerCase.compareTo(CASE_LIMIT) >= 0
                || unitsPerCase.stripTrailingZeros().scale() > precision)) {
            throw new BusinessRuleException("Case conversion must be positive, below 1000000000 and within quantity precision");
        }
        if (units.caseBarcode() != null && unitsPerCase == null) {
            throw new BusinessRuleException("Case barcode requires a case conversion");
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
            throw new BusinessRuleException("Barcode must contain 1 to 128 printable ASCII characters without spaces");
        }
    }

    private Product save(Product product) {
        try {
            return productRepository.saveAndFlush(product);
        } catch (DataIntegrityViolationException ex) {
            if (ex.getCause() instanceof ConstraintViolationException violation
                    && violation.getConstraintName() != null
                    && violation.getConstraintName().toLowerCase(Locale.ROOT).contains(BARCODE_UNIQUE_CONSTRAINT)) {
                throw new BusinessRuleException("Barcode already exists in this workspace", "BARCODE_ALREADY_EXISTS");
            }
            throw ex;
        }
    }

    private void validatePrice(BigDecimal price, String currency) {
        int digits = CurrencyUnit.find(currency).minorUnits();
        if (price.stripTrailingZeros().scale() > digits || price.compareTo(BigDecimal.TEN.pow(10)) >= 0) {
            throw new BusinessRuleException("Price exceeds supported precision for " + currency);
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
                        product.getBarcode(Kind.BASE), product.getBarcode(Kind.CASE)));
    }

    private ProductResponse toResponse(ProductMeta meta, UUID stockWarehouseId, WarehouseAccess.Scope scope,
            Map<UUID, BigDecimal> balances) {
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
                balances);
    }
}
