package com.prodwatch.api.service;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.function.Supplier;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.prodwatch.api.dto.movement.StockMovementCreate;
import com.prodwatch.api.dto.movement.StockMovementResponse;
import com.prodwatch.api.dto.transaction.TransactionCreate;
import com.prodwatch.api.dto.transaction.TransactionResponse;
import com.prodwatch.api.error.OperationKeyConflictException;
import com.prodwatch.api.error.ResourceNotFoundException;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.security.TenantContext;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class PostingOperations {
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;
    private final WarehouseAccess access;
    private final StockMovementService movements;
    private final TransactionService transactions;

    public PostingOperations(JdbcTemplate jdbc, ObjectMapper json, WarehouseAccess access,
            StockMovementService movements, TransactionService transactions) {
        this.jdbc = jdbc;
        this.json = json;
        this.access = access;
        this.movements = movements;
        this.transactions = transactions;
    }

    @Transactional
    public StockMovementResponse movement(UUID key, StockMovementCreate input, CurrentUser user) {
        return execute(key, "movement", input, user, StockMovementResponse.class, saved -> {
            if (!access.forUser(user).allowsMovement(saved.fromWarehouseId(), saved.toWarehouseId())) {
                throw new ResourceNotFoundException("Stock movement not found");
            }
        }, () -> movements.create(input, user));
    }

    @Transactional
    public TransactionResponse checkout(UUID key, TransactionCreate input, CurrentUser user) {
        return execute(key, "checkout", input, user, TransactionResponse.class, saved -> {
            var scope = access.forUser(user);
            for (var line : saved.items()) scope.require(line.warehouseId());
        }, () -> transactions.checkout(input, user));
    }

    private <T> T execute(UUID key, String kind, Object input, CurrentUser user, Class<T> type,
            Consumer<T> authorizeReplay, Supplier<T> post) {
        if (key == null) return post.get();
        UUID tenant = TenantContext.requireEcosystemId(user);
        String hash = fingerprint(input);
        // A competing insert waits here for the winner to commit or roll back.
        int inserted = jdbc.update("""
                insert into operation_results (ecosystem_id, operation_key, actor_id, kind, request_hash)
                values (?, ?, ?, ?, ?) on conflict do nothing
                """, tenant, key, user.getUserId(), kind, hash);
        if (inserted == 0) {
            return jdbc.queryForObject("""
                    select actor_id, kind, request_hash, response_json from operation_results
                    where ecosystem_id = ? and operation_key = ?
                    """, (rs, row) -> {
                if (!user.getUserId().equals(rs.getObject("actor_id", UUID.class)) || !kind.equals(rs.getString("kind"))) {
                    throw new OperationKeyConflictException();
                }
                T saved;
                try {
                    saved = json.readValue(rs.getString("response_json"), type);
                } catch (JsonProcessingException e) {
                    throw new IllegalStateException("Cannot read saved operation result", e);
                }
                authorizeReplay.accept(saved);
                if (!hash.equals(rs.getString("request_hash"))) throw new OperationKeyConflictException();
                return saved;
            }, tenant, key);
        }
        T result = post.get();
        try {
            jdbc.update("update operation_results set response_json = ? where ecosystem_id = ? and operation_key = ?",
                    json.writeValueAsString(result), tenant, key);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Cannot save operation result", e);
        }
        return result;
    }

    private String fingerprint(Object input) {
        try {
            byte[] bytes = json.writeValueAsBytes(json.valueToTree(input));
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (JsonProcessingException | NoSuchAlgorithmException e) {
            throw new IllegalStateException("Cannot identify posting request", e);
        }
    }
}
