package com.prodwatch.api.dto.reports;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

public final class InventoryReport {
    private InventoryReport() {}

    public record Filter(UUID cutoff, LocalDate businessDay, Instant asOf, UUID warehouseId, UUID productId) {}
    public record Row(UUID productId, String sku, String productName, UUID warehouseId, String warehouseName,
                      String baseUnit, String opening, String movement, String closing, String inTransit) {}
    public record Totals(String baseUnit, String opening, String movement, String closing, String inTransit) {}
    public record Movement(UUID id, UUID productId, UUID warehouseId, String baseUnit, String kind,
                           Instant occurredAt, String onHandDelta, String inTransitDelta) {}
    public record Summary(UUID cutoff, LocalDate businessDay, String businessTimeZone, Instant asOf,
                          List<Row> items, int page, int size, long total, List<Totals> totals) {}
    public record Detail(UUID cutoff, LocalDate businessDay, String businessTimeZone, Instant asOf,
                         List<Movement> items, int page, int size, long total) {}
}
