package com.prodwatch.api.repository;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import com.prodwatch.api.dto.PageResponse;
import com.prodwatch.api.dto.product.CatalogSort;
import com.prodwatch.api.dto.product.StockCurrencySummary;
import com.prodwatch.api.dto.product.SupplierPartReference;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class CatalogSearchRepository {
    private static final String PART_MATCH = "lower(r.part_number) like lower(:term) escape '!'";
    private final NamedParameterJdbcTemplate jdbc;

    public CatalogSearchRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public PageResponse<UUID> search(UUID tenant, boolean workspaceWide, Set<UUID> assignedSites, UUID warehouse,
            String search, String category, boolean lowStock, CatalogSort sort, int page, int size) {
        var params = new MapSqlParameterSource("tenant", tenant);
        var from = new StringBuilder(" from products p where p.ecosystem_id = :tenant");
        if (search != null && !search.isBlank()) {
            params.addValue("term", containsLiteral(search));
            from.append("""
                     and (lower(p.name) like lower(:term) escape '!' or lower(p.sku) like lower(:term) escape '!'
                     or exists (select 1 from product_supplier_references r
                                where r.ecosystem_id = p.ecosystem_id and r.product_id = p.id
                    """).append(" and ").append(PART_MATCH).append("))");
        }
        if (category != null && !category.isBlank()) {
            params.addValue("category", category);
            from.append(" and ").append(ProductRepository.CATEGORY_KEY).append(" = lower(:category)");
        }
        String balances = " from inventory_balances b where b.ecosystem_id = p.ecosystem_id and b.product_id = p.id";
        if (warehouse != null) {
            params.addValue("site", warehouse);
            balances += " and b.warehouse_id = :site";
            from.append(" and (p.default_warehouse_id = :site or exists (select 1").append(balances).append("))");
        } else if (workspaceWide) {
            balances += " and b.warehouse_id = p.default_warehouse_id";
        } else if (lowStock && !assignedSites.isEmpty()) {
            params.addValue("sites", assignedSites);
            balances += " and b.warehouse_id in (:sites)";
        }
        if (lowStock) {
            if (!workspaceWide && assignedSites.isEmpty()) return new PageResponse<>(List.of(), page, size, 0);
            from.append(" and coalesce((select sum(b.quantity)").append(balances).append("), 0) <= p.low_stock_threshold");
        }
        long total = jdbc.queryForObject("select count(*)" + from, params, Long.class);
        long offset = (long) page * size;
        if (offset >= total) return new PageResponse<>(List.of(), page, size, total);
        String order = switch (sort) {
            case NAME -> "lower(p.name)";
            case SKU -> "lower(p.sku)";
        };
        params.addValue("size", size).addValue("offset", offset);
        var ids = jdbc.queryForList("select p.id" + from + " order by " + order + ", p.id limit :size offset :offset",
                params, UUID.class);
        return new PageResponse<>(ids, page, size, total);
    }

    public List<StockCurrencySummary> stockSummary(UUID tenant, boolean workspaceWide, Set<UUID> assignedSites) {
        if (!workspaceWide && assignedSites.isEmpty()) return List.of();

        var params = new MapSqlParameterSource("tenant", tenant);
        if (!workspaceWide) params.addValue("sites", assignedSites);
        String siteFilter = workspaceWide ? "" : " and warehouse_id in (:sites)";
        return jdbc.query("""
                with on_hand as (
                    select product_id, sum(quantity) as quantity
                    from inventory_balances
                    where ecosystem_id = :tenant%s
                    group by product_id
                )
                select p.price_currency as currency,
                       sum(p.price * coalesce(b.quantity, 0)) as stock_value,
                       sum(case when coalesce(b.quantity, 0) <= p.low_stock_threshold then 1 else 0 end) as low_stock
                from products p
                left join on_hand b on b.product_id = p.id
                where p.ecosystem_id = :tenant
                  and exists (select 1 from warehouses w where w.ecosystem_id = :tenant)
                group by p.price_currency
                order by p.price_currency
                """.formatted(siteFilter), params,
                (row, index) -> new StockCurrencySummary(row.getString("currency"),
                        row.getBigDecimal("stock_value"), row.getLong("low_stock")));
    }

    public Map<UUID, List<SupplierPartReference>> matchingSupplierReferences(
            UUID tenant, List<UUID> productIds, String search) {
        if (search == null || search.isBlank() || productIds.isEmpty()) return Map.of();
        var params = new MapSqlParameterSource("tenant", tenant)
                .addValue("products", productIds)
                .addValue("term", containsLiteral(search));
        var matches = new HashMap<UUID, List<SupplierPartReference>>();
        jdbc.query("""
                select r.product_id, s.id, s.name, r.part_number
                from product_supplier_references r
                join suppliers s on s.ecosystem_id = r.ecosystem_id and s.id = r.supplier_id
                where r.ecosystem_id = :tenant and r.product_id in (:products)
                """ + " and " + PART_MATCH + " order by s.name_key, r.part_number", params, row -> {
            UUID productId = row.getObject("product_id", UUID.class);
            matches.computeIfAbsent(productId, key -> new ArrayList<>()).add(
                    new SupplierPartReference(row.getObject("id", UUID.class), row.getString("name"),
                            row.getString("part_number")));
        });
        return matches;
    }

    private static String containsLiteral(String search) {
        return "%" + search.replace("!", "!!").replace("%", "!%").replace("_", "!_") + "%";
    }
}
