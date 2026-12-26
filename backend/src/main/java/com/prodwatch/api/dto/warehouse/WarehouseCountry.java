package com.prodwatch.api.dto.warehouse;

import java.util.List;

public record WarehouseCountry(String code, Labels labels, List<Region> regions) {
    public WarehouseCountry {
        regions = List.copyOf(regions);
    }

    public record Region(String code, Labels labels) {}

    public record Labels(String en, String es) {}
}
