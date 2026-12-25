package com.prodwatch.api.cache;

import java.util.UUID;

/** Canonical Redis key builders — tenant-scoped where required. */
public final class RedisCacheKeys {

    private RedisCacheKeys() {}

    public static String profile(UUID userId) {
        return "profile:" + userId;
    }

    public static String settings(UUID ecosystemId) {
        return "settings:" + ecosystemId;
    }

    public static String warehousesList(UUID ecosystemId) {
        return "warehouses:" + ecosystemId;
    }

    public static String warehouse(UUID ecosystemId, UUID warehouseId) {
        return "warehouse:" + ecosystemId + ":" + warehouseId;
    }

    public static String productMeta(UUID ecosystemId, UUID productId) {
        return "product:meta:v2:" + ecosystemId + ":" + productId;
    }

    public static String ecosystem(UUID ecosystemId) {
        return "ecosystem:" + ecosystemId;
    }

    public static String movement(UUID ecosystemId, UUID movementId) {
        return "movement:workspace:" + ecosystemId + ":" + movementId;
    }

    public static String audit(UUID ecosystemId, UUID auditId) {
        return "audit:workspace:" + ecosystemId + ":" + auditId;
    }

    public static String transaction(UUID ecosystemId, UUID transactionId) {
        return "txn:" + ecosystemId + ":" + transactionId;
    }

    public static String stockDisplay(UUID ecosystemId, UUID productId, UUID warehouseId) {
        return "stock:" + ecosystemId + ":" + productId + ":" + warehouseId;
    }

    /** Prefix for pattern deletes, e.g. {@code warehouses:{ecosystemId}}*. */
    public static String warehousesListPrefix(UUID ecosystemId) {
        return "warehouses:" + ecosystemId;
    }
}
