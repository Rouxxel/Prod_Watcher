package com.prodwatch.api.dto.reports;

import java.time.Instant;
import java.util.Map;
import java.util.UUID;

public record SettlementClose(Instant closedAt, UUID closedBy, Map<UUID, String> warehouseNames,
        SettlementReport report) {}
