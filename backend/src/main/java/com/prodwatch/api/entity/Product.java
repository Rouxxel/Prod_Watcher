package com.prodwatch.api.entity;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import com.prodwatch.api.dto.product.ProductTax;
import com.prodwatch.api.dto.product.ProductTax.PriceConvention;

import org.hibernate.annotations.BatchSize;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

import jakarta.persistence.CollectionTable;
import jakarta.persistence.Column;
import jakarta.persistence.ElementCollection;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.PrePersist;
import jakarta.persistence.PreUpdate;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;

@Entity
@Table(
        name = "products",
        uniqueConstraints = @UniqueConstraint(name = "idx_products_ecosystem_sku", columnNames = {"ecosystem_id", "sku"}))
public class Product {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private UUID id;

    @Column(name = "name", nullable = false)
    private String name;

    @Column(name = "sku", nullable = false)
    private String sku;

    @Column(name = "category", nullable = false)
    private String category;

    @Column(name = "tax_category_code", length = 64)
    private String taxCategoryCode;

    @Enumerated(EnumType.STRING)
    @Column(name = "price_convention", length = 5)
    private PriceConvention priceConvention;

    @Column(name = "price", nullable = false, precision = 14, scale = 4)
    private BigDecimal price;

    @Column(name = "price_currency", nullable = false, length = 3)
    private String priceCurrency = "USD";

    @Enumerated(EnumType.STRING)
    @Column(name = "base_unit", nullable = false, updatable = false, length = 5)
    private ProductUnit baseUnit = ProductUnit.PIECE;

    @Column(name = "quantity_precision", nullable = false)
    private int quantityPrecision;

    @Column(name = "units_per_case")
    private BigDecimal unitsPerCase;

    @ElementCollection
    @CollectionTable(name = "product_barcodes", joinColumns = @JoinColumn(name = "product_id"))
    @BatchSize(size = 50)
    private List<ProductBarcode> barcodes = new ArrayList<>();

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "default_warehouse_id", nullable = false)
    private Warehouse defaultWarehouse;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "ecosystem_id", nullable = false)
    private Ecosystem ecosystem;

    @Column(name = "low_stock_threshold", nullable = false)
    private int lowStockThreshold;

    @JdbcTypeCode(SqlTypes.ARRAY)
    @Column(name = "images", nullable = false, columnDefinition = "text[]")
    private String[] images = new String[0];

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    protected Product() {}

    public static Product create(
            String name,
            String sku,
            String category,
            BigDecimal price,
            Warehouse defaultWarehouse,
            int lowStockThreshold,
            String[] images) {
        Product product = new Product();
        product.name = name;
        product.sku = sku;
        product.category = category;
        product.price = price;
        product.defaultWarehouse = defaultWarehouse;
        product.ecosystem = defaultWarehouse.getEcosystem();
        product.lowStockThreshold = lowStockThreshold;
        product.images = images != null ? images : new String[0];
        return product;
    }

    @PrePersist
    void onCreate() {
        Instant now = Instant.now();
        if (createdAt == null) {
            createdAt = now;
        }
        updatedAt = now;
        if (images == null) {
            images = new String[0];
        }
    }

    @PreUpdate
    void onUpdate() {
        updatedAt = Instant.now();
    }

    public UUID getId() {
        return id;
    }

    public String getName() {
        return name;
    }

    public void setName(String name) {
        this.name = name;
    }

    public String getSku() {
        return sku;
    }

    public void setSku(String sku) {
        this.sku = sku;
    }

    public String getCategory() {
        return category;
    }

    public void setCategory(String category) {
        this.category = category;
    }

    public ProductTax getTax() {
        return taxCategoryCode == null ? null : new ProductTax(taxCategoryCode, priceConvention);
    }

    public void setTax(ProductTax tax) {
        taxCategoryCode = tax.categoryCode();
        priceConvention = tax.priceConvention();
    }

    public BigDecimal getPrice() {
        return price;
    }

    public String getPriceCurrency() {
        return priceCurrency;
    }

    public void setPriceCurrency(String priceCurrency) {
        this.priceCurrency = priceCurrency;
    }

    public void setPrice(BigDecimal price) {
        this.price = price;
    }

    public ProductUnit getBaseUnit() {
        return baseUnit;
    }

    public int getQuantityPrecision() {
        return quantityPrecision;
    }

    public BigDecimal getUnitsPerCase() {
        return unitsPerCase;
    }

    public String getBarcode(ProductBarcode.Kind kind) {
        return barcodes.stream()
                .filter(barcode -> barcode.getKind() == kind)
                .map(ProductBarcode::getBarcode)
                .findFirst()
                .orElse(null);
    }

    public void setUnits(
            ProductUnit baseUnit, int quantityPrecision, BigDecimal unitsPerCase, String baseBarcode, String caseBarcode) {
        this.baseUnit = baseUnit;
        this.quantityPrecision = quantityPrecision;
        this.unitsPerCase = unitsPerCase;
        barcodes.clear();
        if (baseBarcode != null) {
            barcodes.add(new ProductBarcode(getEcosystemId(), ProductBarcode.Kind.BASE, baseBarcode));
        }
        if (caseBarcode != null) {
            barcodes.add(new ProductBarcode(getEcosystemId(), ProductBarcode.Kind.CASE, caseBarcode));
        }
    }

    public Warehouse getDefaultWarehouse() {
        return defaultWarehouse;
    }

    public void setDefaultWarehouse(Warehouse defaultWarehouse) {
        this.defaultWarehouse = defaultWarehouse;
        if (defaultWarehouse != null) {
            this.ecosystem = defaultWarehouse.getEcosystem();
        }
    }

    public Ecosystem getEcosystem() {
        return ecosystem;
    }

    public UUID getEcosystemId() {
        return ecosystem != null ? ecosystem.getId() : null;
    }

    public int getLowStockThreshold() {
        return lowStockThreshold;
    }

    public void setLowStockThreshold(int lowStockThreshold) {
        this.lowStockThreshold = lowStockThreshold;
    }

    public String[] getImages() {
        return images;
    }

    public void setImages(String[] images) {
        this.images = images;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }
}
