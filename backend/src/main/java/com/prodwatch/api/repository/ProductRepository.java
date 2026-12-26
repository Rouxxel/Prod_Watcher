package com.prodwatch.api.repository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

import jakarta.persistence.LockModeType;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;

import com.prodwatch.api.entity.Product;

public interface ProductRepository extends JpaRepository<Product, UUID> {

    List<Product> findAllByEcosystem_Id(UUID ecosystemId);

    Optional<Product> findByIdAndEcosystem_Id(UUID id, UUID ecosystemId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<Product> findForUpdateByIdAndEcosystem_Id(UUID id, UUID ecosystemId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select p from Product p where p.ecosystem.id = :tenant and p.id in :ids order by p.id")
    List<Product> lockForPosting(UUID tenant, java.util.Collection<UUID> ids);

    Optional<Product> findByEcosystem_IdAndSku(UUID ecosystemId, String sku);

    @Query("""
            SELECT p FROM Product p LEFT JOIN FETCH p.barcodes
            WHERE p.ecosystem.id = :ecosystemId AND p.id = (
                SELECT candidate.id FROM Product candidate JOIN candidate.barcodes code
                WHERE code.ecosystemId = :ecosystemId AND code.barcode = :barcode
            )
            """)
    Optional<Product> findByBarcode(UUID ecosystemId, String barcode);

    @Query("select distinct p from Product p left join fetch p.barcodes where p.ecosystem.id = :tenant and p.id in :ids")
    List<Product> fetchCatalogPage(UUID tenant, List<UUID> ids);

    boolean existsByEcosystem_IdAndSku(UUID ecosystemId, String sku);

    boolean existsByEcosystem_IdAndDefaultWarehouse_Id(UUID ecosystemId, UUID warehouseId);

    List<Product> findByEcosystem_IdAndCategoryIgnoreCase(UUID ecosystemId, String category);

    List<Product> findByEcosystem_IdAndNameContainingIgnoreCase(UUID ecosystemId, String name);

    List<Product> findByEcosystem_IdAndCategoryIgnoreCaseAndNameContainingIgnoreCase(
            UUID ecosystemId, String category, String name);
}
