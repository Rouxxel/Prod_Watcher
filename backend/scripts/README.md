# Backend scripts

## Refresh Acme Demo

Use the seed on a development or disposable environment with matching Supabase Auth, PostgREST and ProdWatch backend services. The seed is scoped to the Acme Demo workspace (`33333333-3333-4333-8333-333333333301`). Supabase migrations must be current through V52. Both fresh installs and databases migrated from the supported V26 baseline retain the three Acme Demo sites supplied by the migrations.

Both wrappers run the same Python 3.9+ script using only the standard library. Populate the following values in `backend/.env` or export them in the current process. Process variables take precedence. Pass `--env-file <path>` to use a separate file.

| Variable | Purpose |
| --- | --- |
| `SUPABASE_URL` | Supabase URL for the target development environment |
| `SUPABASE_SERVICE_ROLE_KEY` | Auth Admin and restricted demo metadata access |
| `SUPABASE_ANON_KEY` | Password sign-in for the demo owner |
| `DEV_SEED_API_URL` | ProdWatch API root ending in `/api/v1`, backed by the same Supabase installation |
| `DEV_SEED_PASSWORD` | Password for newly provisioned accounts and the existing demo owner on reruns |

Use HTTPS for remote endpoints. A local stack can use HTTP on loopback. Choose a dedicated development password and keep the environment file private. Existing demo passwords are preserved.

From the repository root on Windows, run:

```powershell
.\backend\scripts\seed-auth-users.ps1
```

From macOS, Linux or Git Bash, run:

```bash
bash backend/scripts/seed-auth-users.sh
```

| Account | Role | Language | Site access |
| --- | --- | --- | --- |
| `alex@acme.co` | Administrator | English | All demo sites |
| `maya@acme.co` | Warehouse manager | Spanish | Central Depot |
| `jordan@acme.co` | Warehouse worker | English | Central Depot |
| `sam@acme.co` | Inspector | Spanish | North Hub |
| `riley@acme.co` | Cashier | English | Central Depot |
| `devon@acme.co` | Cashier | Spanish | Inactive and banned |

The seed recognizes users it created and legacy fixtures whose name, role and Acme Demo workspace all match. If a seed email belongs to an unrelated account or has conflicting metadata, the command stops before changing existing records. The application verifies the authenticated owner and workspace before posting activity.

The sample records include an opening balance of six filter units at North Hub, a Central Depot purchase order for twelve coffee units, a partial delivery of eight coffee units at USD 8.50 each, and a card checkout for two coffee units. This leaves six coffee units on hand and four still due on the order. Inventory, audit history, receipts, costs, sales and tenders follow the same posting paths used by operators. The seed retains the existing workspace tax policy and uses an application quote for checkout.

Re-run the same wrapper after a partial failure. Stable posting keys preserve earlier successful receipts, movements, orders and checkout. Keep existing seed keys attached to their original fixture identities.

## Refresh activity for existing demo accounts

Pass `--activity-only` to either wrapper to use an existing demo owner and post activity without reprovisioning Auth users or warehouse assignments. [`seed-activity-only.sql`](../../migrations/operations/seed-activity-only.sql) checks completed posting counts for Acme Demo. Use the wrapper for activity writes so the application can maintain the ledger and costing invariants.

## Verify on a disposable stack

Build the packaged backend JAR first, then run the fresh seed, upgrade, and existing-email collision checks. The harness uses cached Docker Compose images for PostgreSQL, Supabase Auth, PostgREST, and the gateway, with the packaged application on disposable local addresses. See `backend/src/test/postgres/compose.yaml` and `compose.demo-seed.yaml` in the same directory for the image references.

```powershell
cd backend
.\gradlew.bat bootJar --no-daemon
cd ..
python backend/src/test/postgres/verify-demo-seed.py
python backend/src/test/postgres/verify-demo-seed.py --upgrade
python backend/src/test/postgres/verify-demo-seed.py --collision
```

On Bash, use `./gradlew bootJar --no-daemon` in `backend/`. The fresh and upgrade modes run the seed twice and compare the resulting records. The collision mode verifies that a demo email in a different workspace is left intact.

To verify the English owner and Spanish restricted employee in Chromium, install frontend dependencies and the Playwright Chromium browser, then run `python backend/src/test/postgres/verify-demo-seed.py --browser`.

[`verify-database.sql`](../../migrations/operations/verify-database.sql) contains broader database checks for interactive development. See [database setup](../../documentation/database/supabase-setup.md) and the [schema reference](../../documentation/database/schema.md).
