# Tech Stack & Verification Commands

## 1. Stack & Key Dependencies

- The frontend uses TypeScript 5, React 19, TanStack React Start 1.168.60 and Router 1.170.41, TanStack Query 5, Vite 7, Tailwind CSS 4 and Radix UI. CI uses Node.js 22 with npm 11.6.2 and `frontend/package-lock.json`.
- The backend uses Java 17, Spring Boot 3.3.5, Spring Data JPA, Spring Security, Flyway and Gradle Wrapper 8.10.2. Supabase supplies PostgreSQL, Auth and Storage. The backend includes Jedis 5.2.0 for Redis.
- Frontend verification uses the Node test runner for translation catalogs and Playwright with Chromium for rendered interface scenarios. Backend tests use JUnit Platform and H2. GitHub Actions uses Ubuntu 24.04. The backend workflow also builds the Docker image and scans it with Trivy. The security workflow runs Gitleaks and an advisory npm audit.

## 2. Canonical CLI Commands

Run each command in the indicated component directory. For PowerShell, replace `./gradlew` with `.\gradlew.bat`. The commands below come from the manifests and workflows.

| Operation | frontend/ | backend/ |
| --- | --- | --- |
| Install | `npm ci` | The wrapper resolves dependencies during the build. |
| Development | `npm run dev` | `./gradlew bootRun` loads the local environment and connects to the configured database. |
| Build | `npm run build` | `./gradlew bootJar --no-daemon -x test` produces `build/libs/app.jar`. CI runs tests separately first. |
| Standalone typecheck | No script or CI step defines one. | Java compilation runs during the build. |
| Lint and formatting | `npm run lint` and `npm run format:check` | No dedicated task appears in the build or CI. |
| Targeted tests | `npm run test:catalog` | `./gradlew test --tests com.prodwatch.api.service.TransactionServiceTest` |
| Application tests | `npm run test:browser` for browser scenarios, in addition to the catalog checks | `./gradlew test --no-daemon` |

After `npm ci` in `frontend/`, install the matching browser once with `npx --no-install playwright install chromium` (Linux CI also installs OS dependencies with `--with-deps`). Browser tests launch their own server. They exercise selected interface flows. Catalog checks validate translation data, including matching keys and placeholders. See the [catalog tests](../../frontend/tests/catalog/) and [browser tests](../../frontend/tests/browser/) for the cases exercised.

The backend workflow's `postgres-migrations` job runs two independent Docker Compose projects using Supabase PostgreSQL 17 and the packaged application's Flyway startup path. To reproduce the job, build the backend JAR, then run these commands in `backend/` with Bash, OpenSSL and Docker Compose v2.

```bash
bash src/test/postgres/fresh-install.sh
bash src/test/postgres/fresh-install.sh --check-upgrade
```

The first command migrates a fresh database. The second targets V26, inserts synthetic workspace data, then starts the current application and compares every legacy workspace field and the original migration history through V26. Both check regional defaults, the profile language column, monetary denominations, and the catalog unit defaults for whole-piece stock. The regional fixture also checks tenant-scoped barcode identities and conversion constraints. Both paths restart the application and compare Flyway history (including checksums) and all public table row counts. The measured-stock fixture posts a 0.750 kg checkout against 1.000 kg, checks the 0.250 kg remainder through PostgreSQL and the running API, and reads a legacy sale. SQL or API assertion failures return a failing exit status. The fixture supplies its own Auth schema and Storage tables, uses local test credentials and removes its containers and volumes on exit.

Both migration paths exercise shipment dispatch and receipt through the packaged HTTP API. The fixture dispatches ten units, receives eight, retries the receipt, and resolves the remaining two by loss or later receipt. It checks the underlying on-hand balances, competing withdrawals, concurrent receipts and the effects of warehouse reassignment on reads, writes and replays. [Shipment fixture](../../backend/src/test/postgres/shipments.sh)

The packaged suite also verifies the ordered V37.1, V39, V40 and V41 migrations, tax schedules, mixed-rate quotes, split tender and change, scoped inventory reports and workbook export. Use `--check-workbook` or `--check-pdf` for a focused export check. Use `--check-restore` with `PRODWATCH_RESTORE_EVIDENCE` set to a new absolute directory to rehearse recovery before workbook checks change the synthetic warehouse assignments. [Recovery guide](../guides/warehouse-recovery.md)

For PostgreSQL connection recovery, run `bash src/test/postgres/fresh-install.sh --check-pool-recovery` after building the JAR. See the [operator guide](../../backend/README.md#closed-database-connections) for interpreting validation warnings.

### Synthetic regional shop verification

Use these fixtures to reproduce the Berlin and Caracas shop examples on disposable test data.

| Shop | Current stock movement example | Proposed sales reference |
| --- | --- | --- |
| Berlin Fixture Shop | Receive 48 pieces, observe 47 in a sample count, record a decrease of one and reconcile to 47. | EUR 11.90 gross at 19% and EUR 10.70 gross at 7% yield EUR 22.60 gross and EUR 2.60 tax. |
| Tienda de prueba Caracas | Receive 10 pieces, observe 11 in a sample count, record an increase of one and reconcile to 11. | A USD 10 sale paid with USD 4 and VES 350 at a synthetic rate of 50 VES/USD returns VES 50 change. Net tender totals are USD 4 and VES 300. |

The PostgreSQL fixture runs on both the fresh and upgrade paths and rolls back its shop rows. It posts whole-piece entries in the existing inventory ledger and checks the resulting balance. The sample count supplies the observed quantity for a manual adjustment. The mixed-tax and split-payment examples are reference calculations for proposed checkout behavior. [PostgreSQL fixtures](../../backend/src/test/postgres/)

To run the regional browser checks from `frontend/`, use `npm run test:browser -- workspace.spec.ts -g "synthetic regional shops"`. The simulated API supplies completed sale totals to the real dashboard. Playwright creates a named first location in each workspace and verifies that the daily total changes at Berlin midnight after the spring clock change and at Caracas midnight. The browser is set to Honolulu and tests the same daily totals in Spanish and English. [Browser scenarios](../../frontend/tests/browser/workspace.spec.ts)

### Synthetic fiscal acceptance

From `backend/`, run `./gradlew test --tests com.prodwatch.api.service.SyntheticFiscalPilotTest`. The Berlin and Caracas fixtures use the application services to import synthetic sales and linked corrections, settle the business day, and test recovery after an issuer accepts a document and the response times out. They verify the original and correction through the fiscal document read endpoints. The deterministic issuer exists in test code. The suite uses H2 for import, fiscal, ledger and HTTP assertions by default. Run the same suite on a disposable PostgreSQL database with the application migrations applied to verify business-day settlement through the native SQL query.

From `frontend/`, run `npm run test:browser -- fiscal-documents.spec.ts`. These rendered transaction-history checks use a simulated API to verify pending and issued status, original and correction downloads, and document-language retention for each region in English and Spanish.

## 3. Local and hosted operation

1. Copy each component's `.env.example` to its local `.env`. Configure the API's database connection and Supabase Auth using a development project. Configure the frontend's `VITE_API_BASE_URL` with the API prefix (locally `http://localhost:8080/api/v1`). Browser-side Supabase configuration is used for optional product image uploads. [Backend quick start](../../backend/README.md#quick-start-local--supabase) · [Frontend setup](../../frontend/README.md#running-locally)
2. Start the backend and frontend using the development commands above. Open `http://localhost:8000`. Use `GET /api/v1/health` on the API to confirm database connectivity, then sign in and load the product list to exercise browser-to-API authentication and CORS.
3. For hosting, the repo provides a Java [Dockerfile](../../backend/Dockerfile) and a [Render deployment guide](../../backend/README.md#render-deployment). The frontend documents Vercel SSR with `frontend/` as the project root, and an optional Cloudflare Workers path. Configure the frontend's API base URL, allow its origin in the API's CORS configuration and register the matching confirmation URL with Supabase. [Vercel configuration](../../frontend/vercel.json) · [Frontend deployment instructions](../../frontend/README.md#vercel-primary)
4. Verify the deployed revision, database health and a signed-in read in the target environment. A successful local build or CI run only verifies that revision under the corresponding test configuration.

The CI definitions are in [frontend.yml](../../.github/workflows/frontend.yml), [backend.yml](../../.github/workflows/backend.yml) and [security.yml](../../.github/workflows/security.yml).

### Opening-stock batch timing

The disposable PostgreSQL fixture creates 200 distinct piece SKUs at one location, previews an opening sheet through the HTTP API, confirms it, and checks all 200 row links. The fresh-install command above prints both durations. One local Windows/Docker run on PostgreSQL 17.12 took 559 ms for preview and 763 ms for confirmation. These wall-clock measurements include the local Docker and HTTP calls against a warmed application. Production latency, browser rendering and concurrent imports require separate measurements.

### Catalog search benchmark

The fresh and seeded upgrade checks verify that the catalog indexes follow the shipment migration. After dispatch, partial receipt and loss reconciliation, the employee's paged search reports the destination ledger balance, hides the source warehouse and preserves the matching total on an empty second page.

From `backend/`, run `./gradlew bootJar` followed by `bash src/test/postgres/fresh-install.sh --benchmark-catalog`. The disposable PostgreSQL fixture adds 2,000 matching products and 2,000 inbound ledger entries in one workspace at one site. It checks that an employee assigned elsewhere can page shared metadata and sees no rows in their warehouse-filtered search.

After three warm-up requests per route, four concurrent readers each draw from a pool of 20 timed requests per route. The reported nearest-rank p95 includes the HTTP response body transfer on container loopback. Both requests filter on the same name, category and warehouse. The legacy array returns all 2,000 rows and the paged route returns the first 50 plus the matching total. The benchmark measures time to display the first page. One local Windows/Docker run with PostgreSQL 17.12 measured a p95 of 309.682 ms for the array and 104.550 ms for the page, a 66.2% reduction in first-page latency. Merchant workload and latency targets still require pilot agreement.
