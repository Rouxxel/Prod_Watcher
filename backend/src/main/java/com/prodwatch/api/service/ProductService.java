package com.prodwatch.api.service;

import java.math.BigDecimal;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.UUID;
import java.util.regex.Pattern;

import com.prodwatch.api.dto.settings.CurrencyUnit;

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
import com.prodwatch.api.repository.ProductRepository;
import com.prodwatch.api.repository.StockMovementRepository;
import com.prodwatch.api.repository.WarehouseRepository;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.security.TenantContext;

import org.hibernate.exception.ConstraintViolationException;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

@Service
public class ProductService {

    private static final BigDecimal CASE_LIMIT = BigDecimal.TEN.pow(9);
    private static final Pattern BARCODE = Pattern.compile("[!-~]{1,128}");
    private static final String BARCODE_UNIQUE_CONSTRAINT = "product_barcodes_tenant_code_unique";

    private final ProductRepository productRepository;
    private final StockMovementRepository stockMovementRepository;
    private final WarehouseRepository warehouseRepository;
    private final InventoryBalanceService inventoryBalanceService;
    private final AuditService auditService;
    private final RedisCacheService cacheService;
    private final RedisCacheTtls cacheTtls;
    private final SettingsService settingsService;

    public ProductService(
            ProductRepository productRepository,
            StockMovementRepository stockMovementRepository,
            WarehouseRepository warehouseRepository,
            InventoryBalanceService inventoryBalanceService,
            AuditService auditService,
            RedisCacheService cacheService,
            RedisCacheTtls cacheTtls,
            SettingsService settingsService) {
        this.productRepository = productRepository;
        this.stockMovementRepository = stockMovementRepository;
        this.warehouseRepository = warehouseRepository;
        this.inventoryBalanceService = inventoryBalanceService;
        this.auditService = auditService;
        this.cacheService = cacheService;
        this.cacheTtls = cacheTtls;
        this.settingsService = settingsService;
    }

    @Transactional(readOnly = true)
    public List<ProductResponse> list(
            String category, String search, Boolean lowStock, UUID stockWarehouseId, CurrentUser user) {
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
        List<Product> products;
        if (category != null && !category.isBlank() && search != null && !search.isBlank()) {
            products = productRepository.findByEcosystem_IdAndCategoryIgnoreCaseAndNameContainingIgnoreCase(
                    ecosystemId, category, search);
        } else if (category != null && !category.isBlank()) {
            products = productRepository.findByEcosystem_IdAndCategoryIgnoreCase(ecosystemId, category);
        } else if (search != null && !search.isBlank()) {
            products = productRepository.findByEcosystem_IdAndNameContainingIgnoreCase(ecosystemId, search);
        } else if (Boolean.TRUE.equals(lowStock)) {
            products = inventoryBalanceService.getLowStockProducts(ecosystemId);
        } else {
            products = productRepository.findAllByEcosystem_Id(ecosystemId);
        }
        return products.stream().map(product -> toResponse(product, stockWarehouseId, ecosystemId)).toList();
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
        return toResponse(meta, null, ecosystemId);
    }

    @Transactional(readOnly = true)
    public ProductBarcodeResponse getByBarcode(String barcode, UUID stockWarehouseId, CurrentUser user) {
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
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
        return new ProductBarcodeResponse(toResponse(product, stockWarehouseId, ecosystemId), kind, baseUnitsPerScan);
    }

    @Transactional
    public ProductResponse create(ProductCreate dto, CurrentUser user) {
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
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

        auditService.log(user.getUserId(), "PRODUCT_CREATED", "product", product.getId(), product.getSku());
        return toResponse(product, null, ecosystemId);
    }

    @Transactional
    public ProductResponse update(UUID id, ProductUpdate dto, CurrentUser user) {
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
        Product product = productRepository.findForUpdateByIdAndEcosystem_Id(id, ecosystemId)
                .orElseThrow(() -> new ResourceNotFoundException("Product not found"));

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
        auditService.log(user.getUserId(), "PRODUCT_UPDATED", "product", id, product.getSku());
        evictProductMeta(ecosystemId, id);
        return toResponse(product, null, ecosystemId);
    }

    @Transactional
    public void delete(UUID id, CurrentUser user) {
        UUID ecosystemId = TenantContext.requireEcosystemId(user);
        Product product = load(id, user);
        productRepository.delete(product);
        auditService.log(user.getUserId(), "PRODUCT_DELETED", "product", id, product.getSku());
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

    private ProductResponse toResponse(Product product, UUID stockWarehouseId, UUID ecosystemId) {
        return toResponse(toMeta(product), stockWarehouseId, ecosystemId);
    }

    private ProductResponse toResponse(ProductMeta meta, UUID stockWarehouseId, UUID ecosystemId) {
        BigDecimal stock = stockWarehouseId != null
                ? inventoryBalanceService.getStock(ecosystemId, meta.id(), stockWarehouseId)
                : inventoryBalanceService.getStockAtDefaultWarehouse(ecosystemId, meta.id());
        return new ProductResponse(
                meta.id(),
                meta.name(),
                meta.sku(),
                meta.category(),
                meta.price(),
                meta.priceCurrency(),
                stock,
                meta.defaultWarehouseId(),
                meta.lowStockThreshold(),
                meta.images(),
                meta.units());
    }
}
