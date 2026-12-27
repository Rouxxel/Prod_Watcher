# ProdWatch API

**Spring Boot 3 + Java 17** REST API for ProdWatch inventory and POS. Uses JPA, Flyway, Supabase PostgreSQL, and Supabase JWT auth.

| Resource | Location |
| --- | --- |
| **API reference** | [`API.md`](API.md) |
| Database schema | [`documentation/database/schema.md`](../documentation/database/schema.md) |
| Supabase setup | [`documentation/database/supabase-setup.md`](../documentation/database/supabase-setup.md) |
| Frontend app | [`frontend/README.md`](../frontend/README.md) |

Base package: **`com.prodwatch.api`**. Gradle project: **`prodwatch-api`**.

---

## Ecosystem isolation (multi-tenant)

Each business is an **ecosystem**. The API enforces `ecosystem_id` on every tenant query (warehouses, products, movements, transactions, audit, users, settings). JWT auth requires a non-null `profiles.ecosystem_id` (assigned on sign-up or login bootstrap).

| Flow | Behavior |
| --- | --- |
| `POST /auth/signup` | Supabase user + profile → **new ecosystem** + `admin` role |
| `POST /auth/login` / `confirm-email` | Ensures ecosystem + role if missing (orphan profiles) |
| `POST /users` (provision) | Staff in **admin's** ecosystem |
| List / get by UUID | Scoped to caller's ecosystem; other tenant's id → **404** |

**Demo data:** `scripts/seed-auth-users.*` attaches seed users to the fixed Acme Demo ecosystem (`33333333-3333-4333-8333-333333333301`). New sign-ups do not see it.

**Defense in depth:** Postgres RLS and storage policies (greenfield V12 and V13) scope direct Supabase access; Java API uses service role and enforces tenancy in services.

See [`../migrations/flyway/README.md`](../migrations/flyway/README.md), [`documentation/database/schema.md`](../documentation/database/schema.md), and [`API.md`](API.md) (`UserResponse.ecosystemId`).

---

## Quick start (local + Supabase)

### 1. Prerequisites

- JDK 17+
- Supabase project with Postgres + Auth ([`documentation/database/supabase-setup.md`](../documentation/database/supabase-setup.md))

### 2. Configure environment

```bash
cd backend
cp .env.example .env
```

Edit `.env` with your Supabase credentials:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | JDBC URL to Supabase Postgres (see `.env.example` for direct vs pooler) |
| `SUPABASE_URL` | Project URL (`https://<ref>.supabase.co`) — also used for JWKS (ES256 JWT) |
| `SUPABASE_JWT_SECRET` | Legacy HS256 fallback (optional if project uses asymmetric signing) |
| `SUPABASE_SERVICE_ROLE_KEY` | Admin API (user provisioning) — **server only** |
| `SUPABASE_ANON_KEY` | Auth sign-up/login proxy |
| `CORS_ALLOWED_ORIGINS` | Comma-separated frontend origins (no spaces) |
| `DEV_SEED_PASSWORD` | Password applied when seeding auth users |

Optional:

| Variable | Default | Purpose |
| --- | --- | --- |
| `SERVER_PORT` | `8080` (config) | HTTP port |
| `POS_TAX_RATE` | `0.16` | **Bootstrap only** — seeds `workspace_settings.tax_rate` on first API access when no row exists; checkout reads tax from Settings after that |
| `POS_WAREHOUSE_ID` | — | Fixed warehouse for POS when cart items omit `warehouseId` |
| `SWAGGER_ENABLED` | `true` | Enable/disable Swagger UI and API docs (set to `false` in production) |

### 3. Run

```bash
./gradlew bootRun          # Windows: gradlew.bat bootRun
# or
./start.sh                 # Windows: start.bat
```

`bootRun` and the start scripts load `backend/.env` automatically.

On a **new Supabase project**, enable Auth and Storage and set `SPRING_FLYWAY_BASELINE_VERSION=0` for the first start so the complete historical migration chain runs from V1. On an existing installation with a Flyway history, keep the current migration location. Startup runs `repair()` then `migrate()` and uses the recorded history. See the [migration guide](../migrations/flyway/README.md) for manually provisioned databases.

### 4. Seed dev users (optional)

After migrations and backend startup, follow the [Acme Demo seed guide](scripts/README.md) for the development Supabase configuration, required password, and seed command.

Alternatively, use **owner sign-up**: `POST /api/v1/auth/signup` → confirm email → login (creates a **new** ecosystem with empty inventory).

### 5. Verify

| URL | Purpose |
| --- | --- |
| http://localhost:8080/ | Root health |
| http://localhost:8080/api/v1/health | DB connectivity |
| http://localhost:8080/docs | Swagger UI |
| http://localhost:8080/actuator/health | Spring Actuator |

Log in via `POST /api/v1/auth/login`, then call protected routes with `Authorization: Bearer <token>`. See [`API.md`](API.md).

---

## Domain behavior (integration notes)

### Authentication

- JWT verification supports **ES256/RS256** via Supabase JWKS (`{SUPABASE_URL}/auth/v1/.well-known/jwks.json`) and **HS256** via `SUPABASE_JWT_SECRET` when present.

### Products & stock

- `Product.stock` in API responses is computed from the `inventory_balances` view.
- **`GET /products?warehouseId=`** — when `warehouseId` is set, `stock` is the quantity at that warehouse; otherwise stock at the product's **default warehouse**.
- `product_stock_summary` and `inventory_balances` are ecosystem-scoped (greenfield V8); stock is per default warehouse within the tenant.

### Stock movements

| Type | Warehouses | Extra fields |
| --- | --- | --- |
| `IN` | `to_warehouse_id` required; `from_warehouse_id` null | **`provider`** (required) — external supplier |
| `OUT` | `from_warehouse_id` required; `to_warehouse_id` null | **`recipient`** (required) — customer / third party |
| `TRANSFER` | both warehouses, must differ | — |
| `ADJUSTMENT` | exactly one of from/to | — |

The movement schema is defined in `V7__stock_movements.sql`.

POS checkout creates `OUT` movements with `recipient = "POS customer"`. Refunds/voids create matching `IN` rows.

### Workspace settings

- **One row per ecosystem** in `workspace_settings` (greenfield `V11__workspace_settings.sql`, unique on `ecosystem_id`).
- **Tax at checkout** comes from the settings row for the caller's ecosystem (`SettingsService.getTaxRate(ecosystemId)`).
- **`POS_TAX_RATE`** (env → `prodwatch.pos.tax-rate`) seeds `tax_rate` when bootstrap creates the row for an ecosystem.
- Admins change tax, receipts, and business mode via **`PATCH /api/v1/settings`** or the frontend Settings page.

### POS / transactions

- Cart items may include **`warehouseId`**; checkout deducts stock at that warehouse per line.
- `TransactionResponse` includes **`cashierName`** (profile name) alongside `cashierId`.
- Transaction line items persist **`warehouseId`** in JSON for correct refund routing.

### Audit

- `AuditEntryResponse` includes **`userName`** and **`entityLabel`** (resolved product/warehouse/user names, movement product name, transaction total, etc.).

### PostgreSQL / JPA

- Native enum binding (`PostgreSQLEnumJdbcType`) for `app_role`, `stock_movement_type`, `transaction_status`.
- Filter queries on movements, transactions, and audit use `COALESCE` for optional date bounds (avoids Postgres parameter type inference errors).

---

## CORS checklist

`CORS_ALLOWED_ORIGINS` must list **every** browser origin that calls this API:

1. **Local dev** — `http://localhost:8000` (frontend Vite), plus legacy ports if needed
2. **Vercel production** — add `https://your-app.vercel.app` after first frontend deploy
3. **Cloudflare Workers** (optional edge target) — add the Workers URL only if deployed

After updating CORS on Render, redeploy the backend service. See [`frontend/README.md`](../frontend/README.md) for frontend deploy and CORS configuration.

---

## Optional Redis caching

Redis is **off by default** (`REDIS_ENABLED=false`). When disabled, cache calls no-op and Postgres remains the source of truth. Connection failures are logged; the API still serves traffic with `"redis": "unavailable"` on `GET /`.

TTLs live in [`src/main/resources/core_specs/configuration/config_file.json`](src/main/resources/core_specs/configuration/config_file.json) (`redis_cache.ttl_seconds`). Full mapping: [`REDIS_CACHE_TTL.md`](src/main/resources/core_specs/configuration/REDIS_CACHE_TTL.md).

| Mode | `REDIS_ENABLED` | `REDIS_HOST` | Notes |
| --- | --- | --- | --- |
| Off (default) | `false` | — | No Redis required |
| Local Docker | `true` | `localhost` | `docker run -p 6379:6379 redis:7-alpine` |
| Docker Compose | `true` | `redis` | Uncomment `redis` service in `docker-compose.yml` |
| Redis Cloud | `true` | `<endpoint>` | Set `REDIS_PORT`, `REDIS_PASSWORD`, `REDIS_TLS=true` |

Verify:

```bash
curl http://localhost:8080/
# {"message":"...","build":"...","redis":"disabled"|"connected"|"unavailable"}
```

Rate limiting remains **in-memory** per instance (`RateLimiter`) until a separate distributed limiter is added.

---

## Docker

### Compose (local)

```bash
docker compose up --build
```

### Production image

Run from the repository root so the image build can read the SQL migrations.

```bash
docker build -t prodwatch-api -f backend/Dockerfile .
docker run -p 8080:8080 --env-file backend/.env prodwatch-api
```

The Dockerfile runs `./gradlew clean bootJar` and starts `java -jar app.jar` on port **8080**.

---

## Render deployment

1. Create a **Web Service** using the repository root as its root directory.
2. **Build command:** `cd backend && ./gradlew clean bootJar -x test`
3. **Start command:** `java -jar backend/build/libs/app.jar`
4. Set the full JDBC connection in `DATABASE_URL` as shown in `.env.example`. Use TLS and percent-encode reserved characters in the password.
   - **Session pooler:** Copy the host and user from Supabase **Connect → Session pooler**. The default pooled user is `postgres.<project-ref>` on port 5432. The other connection references in the template do not override `DATABASE_URL`.
   - **Direct:** The default direct user is `postgres`. Render uses IPv4 egress, so the direct endpoint requires the Supabase IPv4 add-on. [Render connection guide](https://render.com/articles/how-to-connect-a-render-service-to-supabase-postgres) · [Supabase connection modes](https://supabase.com/docs/guides/database/connecting-to-postgres)
   - **Connection budget:** With the current defaults, each running backend process can hold 10 Hikari connections. Include all replicas, old and new instances during deployment, and other database clients when comparing demand with the project's session pool and Postgres connection limits.
5. Set `CORS_ALLOWED_ORIGINS` to your Vercel URL + local dev origins.
6. **Production security hardening:**
   - Set `SPRING_PROFILES_ACTIVE=prod` to activate production profile
   - Set `SWAGGER_ENABLED=false` to disable Swagger UI in production
7. Post-deploy smoke test:
   - `GET /actuator/health`
   - `GET /docs` (should return 404 if `SWAGGER_ENABLED=false`)
   - Preflight `OPTIONS` from Vercel origin
   - Authenticated `GET /api/v1/products` from the hosted frontend

Alternatively, deploy via Docker using `backend/Dockerfile` and the repository root as the build context.

### Closed database connections

When Hikari reports `Failed to validate connection`, record the UTC time and instance ID. Check whether the next `GET /api/v1/health` returns HTTP 200 with `database` set to `connected`. That endpoint performs a database read. Review latency and errors on inventory and checkout requests during the same interval.

- **Single burst.** Compare its timestamp with Render restarts, Supabase maintenance, and pooler or database restarts. If reads resumed promptly, connection counts recovered, and requests stayed within their deadlines, record the event as a recovered disconnect.
- **Recurring bursts or failed reads.** Record the interval between bursts and compare active, idle and waiting connections (when available) with replica count and the connection budget above. Check for connection acquisition timeouts, HTTP errors and elevated request latency. Hikari's configured acquisition timeout is 30 seconds. Overall request latency also includes database and application work.
- **Lifetime changes.** Determine whether the selected database route enforces a maximum connection age or an idle timeout before adjusting Hikari settings. A restart can close connections of any age. Record timestamps, counts and timings without copying connection strings or credentials into incident reports.

---

## Development

```bash
./gradlew test          # H2 in-memory + integration tests
./gradlew clean bootJar # → build/libs/app.jar
```

Test profile uses `src/test/resources/application-test.properties` and [`schema-h2.sql`](../migrations/fixtures/h2/schema-h2.sql) (includes `provider` / `recipient` on `stock_movements`).

API routes and rate limits are config-driven: `src/main/resources/core_specs/configuration/config_file.json`.

Logs are written to `logs/` via `CustomLogger` (configured in the same JSON file).

---

## Project layout

```
backend/
├── API.md                 # REST contract
├── src/main/java/...      # com.prodwatch.api.*
├── src/main/resources/
│   ├── db/migration/      # Active Flyway migrations
│   └── core_specs/        # config_file.json, general_data.json
├── scripts/               # seed-auth-users.*
└── .env.example
```

### PostgreSQL installation test

Build the JAR in `backend/` with `./gradlew bootJar`, then run `bash src/test/postgres/fresh-install.sh`. The test starts disposable Supabase PostgreSQL and Java containers, checks API database health, then restarts the API and verifies the migration history and a saved workspace. It requires Bash and Docker Compose with `up --wait` support.

Add `--check-pool-recovery` to the fresh-install command to close the disposable API’s idle sessions and check a subsequent database-backed read. The test reports HTTP latency, the acquisition timeout, and how long PostgreSQL took to replace all ten sessions.
