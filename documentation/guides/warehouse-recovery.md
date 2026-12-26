# Warehouse restore rehearsal

Use a local Docker context and a packaged backend JAR with inventory reporting and opening-stock batch recovery. The rehearsal creates a source and a restore project on separate internal networks without publishing ports. It requires Bash 5, OpenSSL, Docker Compose v2, and the cached PostgreSQL and Temurin images named in the [fixture Compose file](../../backend/src/test/postgres/compose.yaml).

From `backend/` in an isolated checkout, build and test the packaged application, then run the fixture. Set the evidence path to a new directory outside the checkout.

```bash
./gradlew test --no-daemon
./gradlew bootJar --no-daemon -x test
export PRODWATCH_RESTORE_EVIDENCE="$(mktemp -d)/evidence"
bash src/test/postgres/fresh-install.sh --check-restore
```

From Windows Git Bash, use `./gradlew.bat` for the Gradle commands and export `MSYS_NO_PATHCONV=1` before launching the fixture.

The source runs the fresh-install and inventory fixtures, including stock import, a sale, a partial shipment and a scoped CSV export. It captures a report for an assigned warehouse manager after all fixture business writes finish and saves the cutoff ID and export. It also saves warehouse balances by unit, shipment and resolution details, inventory audit events and authorized site links, and sales counts and amounts by currency and status.

The fixture takes a custom-format logical archive and restores it in a separately initialized database. It measures archive creation, restore, reconciliation and packaged API readiness. It compares the saved SQL totals and business row digests, expires the old report cutoff, and generates a report and scoped CSV at the original as-of time. It then verifies that the new cutoff excludes additional backdated postings while a subsequent cutoff includes them. The fixture removes the two Docker projects on exit and keeps the synthetic archive and comparison files in the evidence directory.

The catalog benchmark uses 2,000 synthetic SKUs and 2,000 receipts, four parallel readers and 20 responses per route. Its p95 includes full HTTP response time inside the API container. The opening-stock benchmark records one preview and one apply against 200 SKUs and checks every row and movement link.

## Reconcile a logical restore before opening it to traffic

Movement and shipment resolution rows carry the PostgreSQL transaction ID that posted them. Audit entries also carry this stamp on schemas with the audit snapshot migration (V41). These IDs and saved report snapshots belong to the source cluster. A newly initialized cluster can exclude restored postings when it compares their source IDs to a new snapshot.

1. Agree the business cutoff, pause writes, and save the expected report and CSV. Keep writes paused until the archive completes. Hold application, worker and direct client access to the restore target until verification is complete.
2. Restore the logical archive into the intended isolated target. Verify the database identity and connect with a database owner role that can change the named triggers and update the affected tables. Run the [reconciliation script](../../backend/scripts/recovery/reconcile-report-visibility.sql) from the repository root using a PostgreSQL client service configured for that target.

   ```bash
   psql -X --dbname='service=prodwatch-offline-restore' \
     --file=backend/scripts/recovery/reconcile-report-visibility.sql
   ```

3. Confirm the script committed before starting the application or allowing Flyway to upgrade the restored schema. Archives from V37.1 through pre-V41 clear the two ledger stamps. Archives with V41 clear audit stamps in the same transaction. If Flyway installs V41 subsequently, restored audit rows begin with null stamps under that migration. Older schemas require a version-appropriate recovery procedure.
4. Expose the API to verification clients and compare the saved business totals and exports against a new report at the agreed cutoff. The script expires every source report cutoff, including workbook cutoffs. An old cutoff returns HTTP 404. Saved report files remain the evidence for snapshots taken while other writes were in flight. Generate new links using the restored database and current permissions.

The script temporarily disables only the named stamping triggers within the transaction, and restores them before committing. Reconciliation rewrites rows with existing stamps, so estimate offline time and storage for WAL and updated table pages at the target volume. Run the script only on a freshly restored logical archive, while the target is offline. A failure rolls back both the stamp reset and cutoff expiry.

## Synthetic rehearsal measurements

The PostgreSQL 17.12 rehearsal reconciled 2,210 balance records, 2,232 movements, three shipments, and seven shipment resolutions. It preserved 22 audit entries, 17 audit-site links and two completed sales totaling USD 12.3600. The warehouse manager's scoped report showed 14.125 kg on hand and 2.380 kg in transit at the saved date and time.

| Measurement | Observation |
| --- | ---: |
| Logical archive size | 398,413 bytes |
| Archive creation | 1,143 ms |
| Restore database startup | 8,238 ms |
| Archive restore | 1,587 ms |
| Report visibility reconciliation | 1,351 ms |
| API readiness after reconciliation | 46,779 ms |
| Total time from restore start to API readiness | 59,599 ms |
| Catalog p95, first 50 rows | 141.522 ms |
| Catalog p95, legacy full result | 679.947 ms |
| Opening-stock preview / apply | 2,508 ms / 6,216 ms |
| Opening-stock row errors | 0 of 200 |

These wall-clock observations include Windows Docker overhead and concurrent local verification. In a separate rehearsal with the audit stamp migration applied, reconciliation took 954 ms, the API was healthy after 72,579 ms, and scoped report and export verification finished after 87,338 ms. The recovery clock starts with the target database. The reconciliation step can be measured separately from API startup.

## Pilot acceptance

Pilot acceptance requires merchant approval, a representative workload, and agreed thresholds for concurrent use, p95 latency, batch errors, recovery time and tolerable data loss. Repeat the reconciliation with synthetic or consented anonymized data under the agreed workload. Verify saved exports and new reports before accepting recovery.
