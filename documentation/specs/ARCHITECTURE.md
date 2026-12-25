# System Architecture

## 1. Directory & File Map

```text
frontend/src/
  router.tsx, routeTree.gen.ts   Router configuration and generated route tree
  routes/                       File-based screens and authenticated layout
  components/, hooks/           UI components, query hooks and client state
  services/, lib/, types/       HTTP clients, shared helpers and contracts
backend/src/main/
  java/com/prodwatch/api/
    Application.java            Spring Boot entry point
    controller/, dto/           REST endpoints and transport records
    service/, security/, error/ Business logic, request identity and errors
    entity/, repository/        JPA models and persistence
    config/, cache/             Startup, web configuration and Redis support
  resources/db/migration/       Configured Flyway migration location
backend/src/test/
  java/com/prodwatch/api/       Service, controller, persistence and startup tests
  resources/                    H2 schema and test profile
docs/                           Existing PRD, design, schema and setup guides
.github/workflows/              Frontend, backend and security checks
```

## 2. Module Boundaries & Responsibilities

- Inventory and POS screens call hooks and domain-specific clients. The router creates the QueryClient. The shared HTTP client resolves paths against `VITE_API_BASE_URL`, attaches the access token to protected requests, and clears it on an authenticated 401.
- Spring controllers accept DTOs and delegate to services. The security layer establishes request identity and tenant context. Repository queries scope business records to an ecosystem. Each owner signup creates a workspace. Provisioned staff belong to their admin's workspace.
- Inventory balances derive from stock movements. The POS flow records sales against products and warehouses. Settings, users and audit entries are scoped to the workspace. See the [schema reference](../../docs/DATABASE_SCHEMA.md).

## 3. Data Models & API Contracts

- The REST API is rooted at `/api/v1`. Its inventory, POS, auth, administrative and settings endpoints are documented in [backend/API.md](../../backend/API.md).
- V27 extends the V1 through V26 database baseline with workspace settings for business country, base currency, business time zone and sales preference per ecosystem. Existing workspaces retain sales access. Regional fields stay unset until an admin selects them, and legacy sales retain their original amounts with unknown denomination.
- `TransactionCreate` accepts `items`, `subtotal`, `tax` and `total`. Each cart line carries its warehouse context so a sale can span warehouses.
- Paginated responses using `PageResponse<T>` contain `content`, `page`, `size` and `total`. Errors handled by `GlobalExceptionHandler` use `status`, `error` and `detail`. The frontend HTTP client handles empty and 204 responses.
- Application configuration selects `classpath:db/migration` for both fresh and existing installations. The V16-to-V17 compatibility callback creates the audit label before its historical backfill. The alternative squashed scripts live outside the active location. See the [migration guide](../../backend/src/main/resources/db/migration/README.md) for initial baseline selection.

## 4. Shared / High-Contention Files

- `frontend/src/types/index.ts`, `services/api.ts`, `hooks/queries.ts` and `router.tsx` under the frontend source tree affect multiple screens. File-based routes feed the generated `routeTree.gen.ts`.
- Coordinate changes across Java DTOs, frontend service types and [the REST contract](../../backend/API.md) when changing an endpoint.
- Flyway version numbers are shared across database work. Coordinate new migrations with `backend/src/test/resources/schema-h2.sql` and the schema reference.

## 5. Proposed design for regional inventory and sales

These design decisions describe the expansion in the [product requirements](PRD.md). Sections 1 through 4 describe the current application.

- **Language and regional settings.** Keep the employee's interface language separate from the workspace currency and business time zone. The first interface languages are English and Spanish in both markets. Use UTF-8 JSON message catalogs grouped by language and feature, such as `locales/es/inventory.json`. A shared React translation layer resolves stable message keys, named placeholders and plural forms, with English as the fallback. Server rendering and browser hydration must agree on the initial language. Format amounts and dates with explicit currency and time zone, and preserve merchant-entered names and SKUs.
- **Warehouse operations.** Keep one catalog per workspace as locations are added. Scope staff operations and reports by both role and assigned locations. Record dispatch and receipt as linked events so a partial delivery leaves a measurable in-transit balance. Repeated import, receipt or checkout requests must preserve the original posting.
- **Sales records.** Store each line's unit, price, applied tax and currency at checkout. Record payment method, tender currency, amount and change. When conversion applies, retain the rate, its source and effective date. Reprints use the issued document's stored language and values.
