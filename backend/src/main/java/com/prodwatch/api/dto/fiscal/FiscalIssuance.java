package com.prodwatch.api.dto.fiscal;

import java.util.Objects;
import java.util.UUID;

public final class FiscalIssuance {
    private FiscalIssuance() {}

    public enum Kind { SALE, CORRECTION }

    public enum Status { PENDING_RECONCILIATION, ISSUED }

    public record Operation(
            UUID operationId, UUID ecosystemId, UUID transactionId, Kind kind, UUID originalOperationId,
            String language, byte[] payload) {
        public Operation {
            payload = payload.clone();
        }

        @Override
        public byte[] payload() {
            return payload.clone();
        }
    }

    public record Artifact(String providerReference, String mediaType, byte[] bytes) {
        public Artifact {
            checkText(providerReference, 240, "provider reference");
            checkText(mediaType, 120, "media type");
            bytes = bytes.clone();
            if (bytes.length == 0) throw new IllegalArgumentException("Fiscal artifact is empty");
        }

        @Override
        public byte[] bytes() {
            return bytes.clone();
        }
    }

    public record State(UUID operationId, Status status) {}

    public record DocumentSummary(
            UUID operationId, Kind kind, Status status, String language, UUID originalOperationId,
            String providerReference) {}

    public record Document(
            UUID operationId, UUID transactionId, Kind kind, UUID originalOperationId,
            String provider, String language, Artifact artifact) {}

    public interface Provider {
        // Stable route identity. Reconciliation must use the same route/account as submission.
        String id();

        // Return SAFE_TO_SUBMIT only when retrying the operation is safe. Lookups must be time-bounded.
        Lookup lookup(UUID operationId) throws UncertainOutcome;

        // Submit with a bounded timeout and produce the artifact in the operation's language.
        // Submission must be idempotent by operation ID, including overlapping or delayed deliveries.
        Artifact submit(Operation operation) throws UncertainOutcome;
    }

    public sealed interface Lookup permits Found, Missing {}

    public record Found(Artifact artifact) implements Lookup {
        public Found {
            Objects.requireNonNull(artifact);
        }
    }

    public enum Missing implements Lookup {
        SAFE_TO_SUBMIT,
        UNKNOWN
    }

    public static final class UncertainOutcome extends Exception {}

    private static void checkText(String value, int maxLength, String field) {
        if (value == null || value.isBlank() || value.length() > maxLength) {
            throw new IllegalArgumentException("Invalid fiscal " + field);
        }
    }
}
