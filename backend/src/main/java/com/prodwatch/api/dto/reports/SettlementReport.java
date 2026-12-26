package com.prodwatch.api.dto.reports;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

public record SettlementReport(
        LocalDate businessDate,
        String timeZone,
        Instant startsAt,
        Instant endsBefore,
        int undatedCorrections,
        List<Row> rows,
        List<SalesSummary.Row> sales) {

    public enum Attribution { SINGLE_SITE, MULTI_SITE, UNKNOWN_SITE }

    public record Row(
            Attribution attribution,
            List<UUID> warehouseIds,
            String currency,
            String method,
            String received,
            String change,
            String corrections,
            String net) {}
}
