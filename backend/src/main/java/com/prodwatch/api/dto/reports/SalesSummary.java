package com.prodwatch.api.dto.reports;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import com.prodwatch.api.dto.reports.SettlementReport.Attribution;

public record SalesSummary(
        String timeZone, Instant startsAt, Instant endsBefore, int undatedCorrections,
        List<Row> rows, List<Day> days) {

    public record Day(LocalDate businessDate, List<Row> rows) {}

    public record Row(Attribution attribution, List<UUID> warehouseIds, String currency,
            String sales, String refunds, String voids, String net, String taxCollected) {}
}
