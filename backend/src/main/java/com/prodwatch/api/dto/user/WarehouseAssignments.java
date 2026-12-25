package com.prodwatch.api.dto.user;

import java.util.List;
import java.util.Set;
import java.util.UUID;
import jakarta.validation.constraints.NotNull;

public record WarehouseAssignments(boolean workspaceWide, List<UUID> warehouseIds) {
    public record Update(@NotNull Set<@NotNull UUID> expectedWarehouseIds, @NotNull Set<@NotNull UUID> warehouseIds) {}
}
