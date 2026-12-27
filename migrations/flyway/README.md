# ProdWatch database migrations

The configured Flyway location is `classpath:db/migration`. New and existing installations use the same versioned scripts. The alternative V1-V14 scripts in [`../archive/v1-v14/`](../archive/v1-v14/) reuse version numbers and are outside the active location.

| Versions | Changes |
| --- | --- |
| V1-V7 | Types, auth helpers, profiles, roles, warehouses, products, stock movements and balances |
| V8-V12 | Audit entries, transactions, RLS, product image storage and initial seed data |
| V13-V17 | Transaction status rename, supplier and recipient fields, user deletion references and audit label backfill |
| V18-V22 | Workspace settings, ecosystems, tenant backfill and constraints |
| V23-V26 | Ecosystem RLS and views, nullable profile ecosystem, demo activity and storage path isolation |

## Fresh installation

Provision Supabase Auth and Storage before starting the API. On a new project with no ProdWatch tables or history, set `SPRING_FLYWAY_BASELINE_VERSION=0` for the first startup. This also starts at V1 if a platform extension already created objects in `public`. Once the history table exists, Flyway uses the recorded versions on subsequent starts.

The migration callback creates the nullable `audit_entries.entity_label` column between V16 and V17. V17 then backfills available profile names. An interrupted installation at V16 can restart normally.

## Existing installation

Use the same migration location for databases with the historical V1-V26 chain. The callback skips histories that have already applied V17. The application's default baseline of 12 is intended only for databases initialized manually through V12 that have no Flyway history. Verify the schema before adopting a manually provisioned database.

Add new schema changes as new versions. Keep deployed versioned scripts intact, and mirror structural changes in the H2 test schema.

See [backend setup](../../backend/README.md) for build and PostgreSQL test commands.
