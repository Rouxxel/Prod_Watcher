package com.prodwatch.api.support;

import java.util.UUID;

import com.prodwatch.api.util.CustomLogger;
import jakarta.persistence.EntityManager;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

import org.junit.jupiter.api.BeforeAll;

public abstract class AbstractIntegrationTest {

    @Autowired
    private EntityManager fixtureEntities;

    @Autowired
    private JdbcTemplate fixtureJdbc;

    protected void assignWarehouse(UUID site, UUID... employees) {
        if (fixtureEntities.isJoinedToTransaction()) fixtureEntities.flush();
        for (UUID employee : employees) {
            fixtureJdbc.update("insert into warehouse_assignments (ecosystem_id, user_id, warehouse_id) values (?, ?, ?)",
                    TestFixtures.DEMO_ECOSYSTEM_ID, employee, site);
        }
    }

    @BeforeAll
    static void initLogger() {
        if (!CustomLogger.logDirectory.equals("logs-test")) {
            CustomLogger.setup("logs-test", "prodwatch_test", CustomLogger.LogLevel.ERROR);
        }
    }
}
