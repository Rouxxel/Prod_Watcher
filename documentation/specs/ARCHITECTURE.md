# System Architecture

## 1. Directory & File Map

```text
frontend/src/
  router.tsx, routeTree.gen.ts   Router configuration and generated route tree
  routes/                       File-based screens and authenticated layout
  components/, hooks/           UI components, query hooks and client state
  locales/{en,es}/              UTF-8 message catalogs grouped by feature
  lib/i18n/                     Language negotiation and message lookup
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
frontend/tests/{catalog,browser}/ Message parity checks and rendered Chromium scenarios
documentation/                  Current product guides and technical specifications
docs/                           Earlier product/design documents and database guides
.github/workflows/              Frontend, backend and security checks
```

## 2. Module Boundaries & Responsibilities

- Inventory and POS screens call hooks and domain-specific clients. The router creates the QueryClient. The shared HTTP client resolves paths against `VITE_API_BASE_URL`, attaches the access token to protected requests, and clears it on an authenticated 401.
- Spring controllers accept DTOs and delegate to services. The security layer establishes request identity and tenant context. Repository queries scope business records to an ecosystem. Each owner signup creates a workspace. Provisioned staff belong to their admin's workspace. WarehouseAssignmentService stores each employee's selected warehouses, validates both sides against that workspace and serializes replacements per employee. Administrators retain workspace-wide access independently from this table.
- Inventory balances derive from stock movements. The POS flow records sales against products and warehouses. Settings, users and audit entries are scoped to the workspace. See the [schema reference](../../docs/DATABASE_SCHEMA.md).

### Stock and sales

The product list accepts a warehouse filter. Inventory views derive balances from inbound, outbound, transfer and adjustment postings. Stock movements, ledger-derived balances, Redis display balances and transaction lines use decimal quantities in the SKU base unit. Checkout validates quantities against SKU precision and books server-calculated amounts with the source warehouse, price, currency and applied tax on each line. Unclassified items use the workspace tax rate when applicable. An admin refund or void restores the corresponding quantities to the original locations. [Transaction service](../../backend/src/main/java/com/prodwatch/api/service/TransactionService.java)

### Interface language

The server selects the initial page language from the language cookie and then the request's weighted `Accept-Language` values. Regional Spanish tags resolve to `es`; English is the default. The React provider shares that language with the page and updates the document's `lang` and preference cookie when the selector changes. The signed-in profile can supply an account preference. Message catalogs use stable keys, named placeholders and locale plural rules across shared UI, inventory, sales and management. Merchant-entered text stays in its original language. [Language selection](../../frontend/src/lib/i18n/language.ts) · [Catalogs and translation](../../frontend/src/lib/i18n/catalog.ts)

## 3. Data Models & API Contracts

- The REST API is rooted at `/api/v1`. Its inventory, POS, auth, administrative and settings endpoints are documented in [backend/API.md](../../backend/API.md).
- V27 extends the V1 through V26 database baseline with workspace settings for business country, base currency, business time zone and sales preference per ecosystem. Existing workspaces retain sales access. Regional fields stay unset until an admin selects them, and legacy sales retain their original amounts with unknown denomination.
- `GET /api/v1/users/me` exposes the authenticated profile's nullable `language`. To remember a choice on that account, send `PATCH /api/v1/users/me/language` with `{"language":"es"}` or `{"language":"en"}`. The endpoint returns the updated user profile and applies to the caller across roles. The browser keeps the local choice and shows a warning if saving it to the account fails. [User endpoints](../../backend/src/main/java/com/prodwatch/api/controller/admin/UsersController.java)
- `TransactionCreate` accepts `items`, `subtotal`, `tax`, `total` and an optional quote token and tender details. Each cart line carries its warehouse context so a sale can span warehouses. Tax-classified lines and tender requests require the current quote token. Daily settlement groups booked amounts and reversals by authorized warehouse scope, native currency and payment method. [Sales API](../../backend/API.md#transactions-pos)
- Paginated responses using `PageResponse<T>` contain `content`, `page`, `size` and `total`. Errors handled by `GlobalExceptionHandler` retain `status`, `error` and `detail`. Insufficient stock returns HTTP 409 with `code: "INSUFFICIENT_STOCK"` and numeric `params.requested` and `params.available`. Validation returns `VALIDATION_FAILED`, `INVALID_EMAIL`, `INVALID_QUANTITY` or `INVALID_SKU`. Clients translate recognized codes in the active language and use localized recovery guidance for missing or unknown codes. They never interpolate server detail into UI messages. The frontend HTTP client handles empty and 204 responses.
- Application configuration selects `classpath:db/migration` for both fresh and existing installations. The V16-to-V17 compatibility callback creates the audit label before its historical backfill. The alternative squashed scripts live outside the active location. See the [migration guide](../../backend/src/main/resources/db/migration/README.md) for initial baseline selection.

## 4. Maintaining contracts

- `frontend/src/types/index.ts`, `services/api.ts`, `hooks/queries.ts` and `router.tsx` under the frontend source tree affect multiple screens. File-based routes feed the generated `routeTree.gen.ts`.
- Coordinate changes across Java DTOs, frontend service types and [the REST contract](../../backend/API.md) when changing an endpoint.
- Flyway version numbers are shared across database work. Coordinate new migrations with `backend/src/test/resources/schema-h2.sql` and the schema reference.

## 5. Proposed design for regional inventory and sales

The following design requirements extend the current application. [Regional product requirements](PRD.md)

- **Regional presentation.** The settings API exposes the currency registry and the workspace stores an independent base currency and IANA time zone. Catalog rows and new sales carry their denomination. The app groups totals by currency and labels historical sales whose denomination is unknown. Business-day filtering uses the configured time zone.
- **Warehouse operations.** Keep one catalog per workspace as locations are added. Scope staff operations and reports by both role and assigned locations. Record dispatch and receipt as linked events so a partial delivery leaves a measurable in-transit balance. Repeated import, receipt or checkout requests must preserve the original posting.
- **Product tax configuration.** The catalog can associate a SKU with a workspace tax category and a gross or net price convention. A workspace schedule resolves the latest version effective at a supplied sale instant, with an optional exclusive expiry. Unclassified SKUs retain a null assignment. Historical receipts retain their booked amounts. [Tax schedules](../../backend/API.md#workspace-tax-schedules)
- **Sales records.** Store each line's unit, price, applied tax and currency at checkout. Record payment method, tender currency, amount and change. When conversion applies, retain the rate, its source and effective date. Reprints use the issued document's stored language and values.

### Warehouse authorization

The Spring API reads assignment rows for the current account when processing an operation. Administrators can access their workspace. Employees can see shared catalog attributes, while stock projections and dashboard totals include only balances at their assigned sites. Warehouse-specific entities, count pagination, sale and adjustment operations intersect workspace roles with site scope. Transfers and mixed-site receipts require access to every site to disclose the full record. A restricted employee can still count the local effect of a transfer at an assigned location. A sale with incomplete historical site information remains available to administrators. Audit events capture the affected locations at write time.

Product metadata uses tenant cache keys. Site-sensitive detail caches either check the current assignment before retrieval or are reserved for workspace-wide readers. Operational queries in the browser also include the workspace, account and role. Supabase restrictive policies complement the application checks for authenticated direct reads and writes. The stock balance view counts both legs of transfers at their authorized locations without exposing the other warehouse.

Catalog search filters and orders scoped product IDs in the database, then loads page metadata, barcode identities and authorized ledger balances in batches within one repeatable-read transaction. The original product list continues to serve existing clients. [Search API](../../backend/API.md#products)
