package com.prodwatch.api.dto.reports;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

import com.prodwatch.api.entity.ProductUnit;

public record BestSellers(String timeZone, Instant startsAt, Instant endsBefore, int undatedCorrections,
        boolean unitsIncomplete, boolean netSalesIncomplete, List<Ranking<ProductUnit>> byUnits,
        List<Ranking<String>> byNetSales) {

    public record Ranking<T>(T denomination, List<Row> rows) {}
    public record Row(UUID productId, String name, String sku, String total) {}
}
