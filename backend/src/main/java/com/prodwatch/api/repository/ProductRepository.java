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

    // Unicode White_Space, expressed in SQL for PostgreSQL and the H2 test profile.
    String CATEGORY_LABEL = "trim(regexp_replace(p.category, "
            + "U&'[\\0009-\\000D\\0020\\0085\\00A0\\1680\\2000-\\200A\\2028\\2029\\202F\\205F\\3000]+', ' ', 'g'))";
    String CATEGORY_KEY = "lower(" + CATEGORY_LABEL + ")";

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

    @Query(value = "select p.* from products p where p.ecosystem_id = :ecosystemId and "
            + CATEGORY_KEY + " = lower(:category)", nativeQuery = true)
    List<Product> findByCategory(UUID ecosystemId, String category);

    List<Product> findByEcosystem_IdAndNameContainingIgnoreCase(UUID ecosystemId, String name);

    @Query(value = "select p.* from products p where p.ecosystem_id = :ecosystemId and "
            + CATEGORY_KEY + " = lower(:category) and position(lower(:name) in lower(p.name)) > 0", nativeQuery = true)
    List<Product> findByCategoryAndNameContaining(UUID ecosystemId, String category, String name);

    @Query(value = "select " + CATEGORY_LABEL + " from products p where p.ecosystem_id = :ecosystemId and "
            + CATEGORY_KEY + " = lower(:category) order by p.created_at, p.id limit 1", nativeQuery = true)
    Optional<String> findCanonicalCategory(UUID ecosystemId, String category);

    @Query(value = "select ranked.label from (select " + CATEGORY_LABEL + " as label, "
            + CATEGORY_KEY + " as category_key, row_number() over (partition by " + CATEGORY_KEY
            + " order by p.created_at, p.id) as category_order from products p where p.ecosystem_id = :ecosystemId) ranked "
            + "where ranked.category_order = 1 and ranked.category_key <> '' order by ranked.category_key", nativeQuery = true)
    List<String> findCategories(UUID ecosystemId);
}
