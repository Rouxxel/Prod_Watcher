package com.prodwatch.api.repository;

import java.util.UUID;

import com.prodwatch.api.error.ResourceNotFoundException;

import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class CatalogAllocationLock {

    private final JdbcTemplate jdbc;

    public CatalogAllocationLock(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public void acquire(UUID ecosystemId) {
        // PostgreSQL's weaker row lock serializes allocation without blocking foreign-key checks.
        jdbc.execute((ConnectionCallback<Void>) connection -> {
            String lock = "PostgreSQL".equals(connection.getMetaData().getDatabaseProductName())
                    ? "FOR NO KEY UPDATE" : "FOR UPDATE";
            try (var statement = connection.prepareStatement("SELECT id FROM ecosystems WHERE id = ? " + lock)) {
                statement.setObject(1, ecosystemId);
                try (var row = statement.executeQuery()) {
                    if (!row.next()) {
                        throw new ResourceNotFoundException("Workspace not found");
                    }
                }
            }
            return null;
        });
    }
}
