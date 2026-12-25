package com.prodwatch.api.repository;

import java.math.BigDecimal;
import java.util.UUID;

import org.springframework.data.jpa.repository.JpaRepository;

import com.prodwatch.api.entity.ProductStockSummary;

public interface ProductStockSummaryRepository extends JpaRepository<ProductStockSummary, UUID> {

    default BigDecimal getDefaultWarehouseStock(UUID productId) {
        return findById(productId).map(ProductStockSummary::getQuantity).orElse(BigDecimal.ZERO);
    }
}
