package com.prodwatch.api.entity;

import java.time.Instant;
import java.util.UUID;

import com.prodwatch.api.dto.warehouse.WarehouseAddressStatus;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.PrePersist;
import jakarta.persistence.PreUpdate;
import jakarta.persistence.Table;

@Entity
@Table(name = "warehouses")
public class Warehouse {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private UUID id;

    @Column(name = "name", nullable = false)
    private String name;

    @Column(name = "location", nullable = false)
    private String location;

    @Column(name = "country_code", length = 2)
    private String countryCode;

    @Column(name = "region_code", length = 6)
    private String regionCode;

    @Column(name = "street_address", length = 255)
    private String streetAddress;

    @Enumerated(EnumType.STRING)
    @Column(name = "address_status", nullable = false, length = 16)
    private WarehouseAddressStatus addressStatus = WarehouseAddressStatus.UNVERIFIED;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "ecosystem_id", nullable = false)
    private Ecosystem ecosystem;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    protected Warehouse() {}

    public static Warehouse create(String name, String location, Ecosystem ecosystem) {
        Warehouse warehouse = new Warehouse();
        warehouse.name = name;
        warehouse.location = location;
        warehouse.ecosystem = ecosystem;
        return warehouse;
    }

    @PrePersist
    void onCreate() {
        Instant now = Instant.now();
        if (createdAt == null) {
            createdAt = now;
        }
        updatedAt = now;
    }

    @PreUpdate
    void onUpdate() {
        updatedAt = Instant.now();
    }

    public UUID getId() {
        return id;
    }

    public String getName() {
        return name;
    }

    public void setName(String name) {
        this.name = name;
    }

    public String getLocation() {
        return location;
    }

    public void setLocation(String location) {
        this.location = location;
    }

    public String getCountryCode() {
        return countryCode;
    }

    public String getRegionCode() {
        return regionCode;
    }

    public String getStreetAddress() {
        return streetAddress;
    }

    public WarehouseAddressStatus getAddressStatus() {
        return addressStatus;
    }

    public void setAddress(String countryCode, String regionCode, String streetAddress, WarehouseAddressStatus status) {
        this.countryCode = countryCode;
        this.regionCode = regionCode;
        this.streetAddress = streetAddress;
        this.addressStatus = status;
    }

    public Ecosystem getEcosystem() {
        return ecosystem;
    }

    public UUID getEcosystemId() {
        return ecosystem != null ? ecosystem.getId() : null;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }
}
