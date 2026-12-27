# Database SQL

- [Flyway migrations](flyway/README.md) are copied into the application JAR at `db/migration`. Keep applied versions unchanged and add a new file for each forward schema change.
- [Archived V1–V14 schema](archive/v1-v14/) is the alternative squashed history. Its versions overlap the active chain. Use the active Flyway migrations for ordinary installs and upgrades.
- [Operations SQL](operations/) contains the demo check, schema verification, and recovery queries. To refresh Acme Demo activity, use the [seed runner](../backend/scripts/README.md) so posting follows the application's inventory and costing rules.
- [PostgreSQL test SQL](fixtures/postgres/) supports the disposable native tests. [H2 test SQL](fixtures/h2/) is copied to the test classpath by Gradle.

Build Docker images with the repository root as the context and `backend/Dockerfile` as the Dockerfile.
