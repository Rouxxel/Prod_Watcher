package com.prodwatch.api.dto.reports;

import java.util.List;
import java.util.UUID;

public final class InventoryCostReport {
    private InventoryCostReport() {}

    public enum Method { WEIGHTED_AVERAGE, FIFO }
    public record MethodStatus(Method method, boolean locked) {}
    public record Money(String currency, String amount) {}
    public record StockRow(UUID warehouseId, String warehouseName, UUID productId, String productName,
            String sku, String baseUnit, String quantity, String unknownQuantity, List<Money> knownCost) {}
    public record Stock(MethodStatus costing, long unknownRows, List<Money> knownCost,
            List<StockRow> rows, boolean hasNext) {}
    public record MarginRow(String currency, String netRevenue, String coveredNetRevenue, String coveredCogs,
            String coveredMargin, int missingCostEvents, int currencyMismatchEvents, int unknownCurrencyEvents) {}
    public record Margin(String timeZone, int undatedCorrections, List<MarginRow> rows, List<Money> nativeCogs) {}
}
