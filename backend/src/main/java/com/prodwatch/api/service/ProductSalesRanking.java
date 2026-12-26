package com.prodwatch.api.service;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumMap;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;

import com.fasterxml.jackson.databind.JsonNode;
import com.prodwatch.api.dto.reports.BestSellers;
import com.prodwatch.api.dto.reports.SettlementReport.Attribution;
import com.prodwatch.api.entity.ProductUnit;
import com.prodwatch.api.service.SettlementReportService.BookedSale;

final class ProductSalesRanking {
    private final Map<UUID, ProductLabel> labels = new HashMap<>();
    private final Map<UUID, BigDecimal> quantities = new HashMap<>();
    private final Map<String, Map<UUID, BigDecimal>> sales = new TreeMap<>();
    private int undatedCorrections;
    private boolean unitsIncomplete;
    private boolean netSalesIncomplete;

    Set<UUID> productIds() {
        return quantities.keySet();
    }

    void add(BookedSale sale, UUID warehouseId) {
        if (warehouseId != null && (sale.sites().attribution() == Attribution.UNKNOWN_SITE
                || !sale.sites().ids().contains(warehouseId))) return;
        if (sale.undatedCorrection()) undatedCorrections++;

        List<BigDecimal> netAmounts = reconciledNetAmounts(sale);
        int direction = (sale.soldAt() == null ? 0 : 1) - (sale.reversedAt() == null ? 0 : 1);
        if (sale.items().isEmpty()) {
            unitsIncomplete = true;
            netSalesIncomplete = true;
        }
        for (int index = 0; index < sale.items().size(); index++) {
            JsonNode line = sale.items().get(index);
            if (warehouseId != null && !warehouseId.toString().equals(line.path("warehouseId").textValue())) continue;
            UUID productId = parseId(line.path("productId").textValue());
            BigDecimal quantity = decimal(line, "qty");
            BigDecimal net = netAmounts.isEmpty() ? null : netAmounts.get(index);
            if (productId != null) {
                var label = new ProductLabel(sale.bookedAt(), line.path("name").textValue(), line.path("sku").textValue());
                labels.merge(productId, label, (old, next) -> next.bookedAt().isAfter(old.bookedAt()) ? next : old);
            }
            if (productId == null || quantity == null || quantity.signum() <= 0) {
                unitsIncomplete = true;
            } else {
                quantities.merge(productId, signed(quantity, direction), BigDecimal::add);
            }
            if (productId == null || sale.currency() == null || net == null) {
                netSalesIncomplete = true;
            } else {
                sales.computeIfAbsent(sale.currency(), ignored -> new HashMap<>())
                        .merge(productId, signed(net, direction), BigDecimal::add);
            }
        }
    }

    BestSellers report(ZoneId zone, Instant start, Instant end, Map<UUID, ProductUnit> units) {
        var quantitiesByUnit = new EnumMap<ProductUnit, Map<UUID, BigDecimal>>(ProductUnit.class);
        quantities.forEach((productId, total) -> {
            ProductUnit unit = units.get(productId);
            if (unit == null) unitsIncomplete = true;
            else quantitiesByUnit.computeIfAbsent(unit, ignored -> new HashMap<>()).put(productId, total);
        });
        return new BestSellers(zone.getId(), start, end, undatedCorrections, unitsIncomplete, netSalesIncomplete,
                rank(quantitiesByUnit), rank(sales));
    }

    private <T> List<BestSellers.Ranking<T>> rank(Map<T, Map<UUID, BigDecimal>> groups) {
        return groups.entrySet().stream().map(group -> new BestSellers.Ranking<>(group.getKey(),
                group.getValue().entrySet().stream()
                        .sorted(Map.Entry.<UUID, BigDecimal>comparingByValue(Comparator.reverseOrder())
                                .thenComparing(Map.Entry.comparingByKey()))
                        .map(score -> {
                            ProductLabel label = labels.get(score.getKey());
                            return new BestSellers.Row(score.getKey(), label.name(), label.sku(),
                                    score.getValue().toPlainString());
                        }).toList())).toList();
    }

    private static List<BigDecimal> reconciledNetAmounts(BookedSale sale) {
        var amounts = new ArrayList<BigDecimal>();
        BigDecimal sum = BigDecimal.ZERO;
        for (JsonNode line : sale.items()) {
            BigDecimal net = lineNet(line);
            if (net == null) return List.of();
            amounts.add(net);
            sum = sum.add(net);
        }
        return sum.compareTo(sale.subtotal()) == 0 && sum.compareTo(sale.gross().subtract(sale.tax())) == 0
                ? amounts : List.of();
    }

    private static BigDecimal lineNet(JsonNode line) {
        JsonNode booked = line.path("amounts");
        if (booked.path("net").isNumber()) return BookedSale.lineAmount(booked, "net");
        if (booked.path("gross").isNumber() && booked.path("tax").isNumber()) {
            return BookedSale.lineAmount(booked, "gross").subtract(BookedSale.lineAmount(booked, "tax"));
        }
        if (!booked.isMissingNode() && !booked.isNull()) return null;

        // Older receipts recorded only the quantity and pre-tax unit price. Reconcile the whole receipt before use.
        BigDecimal qty = decimal(line, "qty");
        BigDecimal unitPrice = decimal(line, "unitPrice");
        return qty == null || unitPrice == null ? null : qty.multiply(unitPrice);
    }

    private static BigDecimal signed(BigDecimal value, int direction) {
        if (direction == 0) return BigDecimal.ZERO.setScale(value.scale());
        return direction > 0 ? value : value.negate();
    }

    private static BigDecimal decimal(JsonNode item, String field) {
        return item.path(field).isNumber() ? item.path(field).decimalValue() : null;
    }

    private static UUID parseId(String text) {
        if (text == null) return null;
        try {
            return UUID.fromString(text);
        } catch (IllegalArgumentException invalidId) {
            return null;
        }
    }

    private record ProductLabel(Instant bookedAt, String name, String sku) {}
}
