package com.prodwatch.api.entity;

import java.util.UUID;

import jakarta.persistence.Column;
import jakarta.persistence.Embeddable;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;

@Embeddable
public class ProductBarcode {

    public enum Kind {
        BASE,
        CASE
    }

    @Column(name = "ecosystem_id", nullable = false)
    private UUID ecosystemId;

    @Enumerated(EnumType.STRING)
    @Column(name = "kind", nullable = false, length = 4)
    private Kind kind;

    @Column(name = "barcode", nullable = false, length = 128)
    private String barcode;

    protected ProductBarcode() {}

    ProductBarcode(UUID ecosystemId, Kind kind, String barcode) {
        this.ecosystemId = ecosystemId;
        this.kind = kind;
        this.barcode = barcode;
    }

    public Kind getKind() {
        return kind;
    }

    public String getBarcode() {
        return barcode;
    }
}
