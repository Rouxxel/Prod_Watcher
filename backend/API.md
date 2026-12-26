# ProdWatch API Reference

Base URL: `http://localhost:8080` (local) or your Render service URL.

All business routes live under **`/api/v1`**. JSON field names are **camelCase** and match `frontend/src/types/index.ts`.

Interactive docs: **[Swagger UI](/docs)** (OpenAPI at `/api-docs`).

---

## Authentication

Protected routes require a Supabase access token:

```http
Authorization: Bearer <accessToken>
```

Obtain a token via `POST /api/v1/auth/login` or `POST /api/v1/auth/confirm-email`. The backend validates the JWT using Supabase **ES256/RS256** keys from `{SUPABASE_URL}/auth/v1/.well-known/jwks.json`, with optional **HS256** fallback via `SUPABASE_JWT_SECRET`. It loads the user from `profiles` + `user_roles`, requires a non-null `ecosystem_id`, and rejects inactive accounts.

### Multi-tenancy (ecosystems)

Each business owner gets an isolated **ecosystem** (tenant). All inventory, POS, audit, user-admin, and settings data is scoped by `ecosystem_id` on the server.

| Concept | Notes |
| --- | --- |
| **Ecosystem** | One row in `ecosystems` per business / workspace |
| **Membership** | `profiles.ecosystem_id` — one ecosystem per user (MVP) |
| **Sign-up** | Creates a **new** ecosystem (empty inventory) + `admin` role |
| **Staff provision** | Admin creates users in **their** ecosystem only |
| **List endpoints** | Return only the caller's ecosystem |
| **GET by UUID** | Cross-ecosystem id → **404** (not 403) |

Demo seed data (`seed-auth-users.ps1`) lives on the fixed **Acme Demo** ecosystem (`33333333-3333-4333-8333-333333333301`). New sign-ups never see it.

`UserResponse` includes `ecosystemId` and `ecosystemName` for display/debug. There is no tenant-switching API in MVP.

### Public routes (no JWT)

| Method | Path |
| --- | --- |
| GET | `/` |
| GET | `/api/v1/health` |
| GET | `/api/v1/auth/bootstrap-status` |
| POST | `/api/v1/auth/signup` |
| POST | `/api/v1/auth/login` |
| POST | `/api/v1/auth/confirm-email` |
| GET | `/docs`, `/actuator/**` |

All other `/api/v1/**` routes require authentication.

---

## Error responses

Errors use a uniform shape:

```json
{
  "status": 404,
  "error": "Not Found",
  "detail": "Product not found"
}
```

| HTTP | When |
| --- | --- |
| 400 | Bean validation failed (`field: message` in `detail`) |
| 401 | Missing/invalid JWT, or profile has no `ecosystem_id` yet |
| 403 | Wrong role |
| 404 | Entity not found, or resource exists in another ecosystem |
| 409 | Insufficient stock (`InsufficientStockException`) |
| 422 | Business rule violation (e.g. duplicate SKU, invalid movement) |
| 429 | Rate limit exceeded |
| 500 | Unexpected server error |

---

## Roles

| Role | Description |
| --- | --- |
| `admin` | Full access |
| `warehouse_manager` | Inventory CRUD (no product delete); read transactions |
| `warehouse_worker` | Products create/update; stock movements create |
| `inspector` | Read-only inventory + audit |
| `cashier` | Read products; checkout (POS) |

### RBAC matrix

| Group | admin | warehouse_manager | warehouse_worker | inspector | cashier |
| --- | --- | --- | --- | --- | --- |
| Products | CRUD | CRU | CU | R | R |
| Warehouses | CRUD | CRUD | R | R | R |
| Stock movements | CRU | CRU | CRU | R | R |
| Audit | R | R | R | R | R |
| Users | full | — | — | — | — |
| Settings | RU | R | R | R | R |
| Transactions | CRUD + refund/void | R | — | R | checkout + R |

Legend: **C** create, **R** read, **U** update, **D** delete.

Settings **U** (PATCH) is admin-only; all roles may **R** (GET) when authenticated. Unauthenticated clients receive **401** and never see `contactEmail` or other fields.

---

## Auth

### GET `/api/v1/auth/bootstrap-status`

Public. Legacy compatibility — always returns `signupAllowed: true` (public owner sign-up is enabled; each sign-up creates a new ecosystem).

**Response 200**

```json
{ "signupAllowed": true }
```

Staff accounts are provisioned by an admin on `/users` (cannot self-sign-up as cashier/worker).

---

### GET `/api/v1/auth/signup-email-available`

Public. Checks whether an email is globally available (auth identity is unique across the platform).

**Query:** `email` (required)

**Response 200**

```json
{ "available": true }
```

---

### POST `/api/v1/auth/signup`

Public. Creates a Supabase auth user and profile, then assigns a **new ecosystem** (empty workspace) and **admin** role. Does not copy demo seed data.

**Body**

```json
{
  "name": "Alex Owner",
  "email": "alex@acme.co",
  "password": "SecurePass123!"
}
```

**Response 200**

```json
{ "message": "Check your email to confirm your account" }
```

---

### POST `/api/v1/auth/login`

Public.

**Body**

```json
{
  "email": "jordan@acme.co",
  "password": "ProdWatchDev2024!"
}
```

**Response 200**

```json
{
  "accessToken": "eyJhbG...",
  "refreshToken": "v1.MR...",
  "expiresIn": 3600,
  "user": {
    "id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
    "name": "Jordan Lee",
    "email": "jordan@acme.co",
    "role": "warehouse_worker",
    "active": true,
    "emailConfirmed": true,
    "ecosystemId": "33333333-3333-4333-8333-333333333301",
    "ecosystemName": "Acme Demo"
  }
}
```

`ecosystemId` / `ecosystemName` identify the user's tenant. Omitted or null only before bootstrap completes (login/confirm-email runs bootstrap first).

---

### POST `/api/v1/auth/logout`

Optional JWT. Revokes session when `Authorization` header is present.

**Response 200** — empty body.

---

### POST `/api/v1/auth/confirm-email`

Public. Completes sign-up after email link; assigns admin if first user.

**Body**

```json
{ "token": "<signup_confirmation_token>" }
```

**Response 200** — same shape as login.

---

### GET `/api/v1/auth/me`

**Roles:** any authenticated user.

**Response 200** — `UserResponse` (see Users).

---

## Health

### GET `/api/v1/health`

Public.

**Response 200**

```json
{
  "status": "ok",
  "database": "connected"
}
```

---

## Products

### GET `/api/v1/products`

**Roles:** any authenticated user.

**Query:** `category`, `search`, `lowStock` (optional), `warehouseId` (optional UUID).

With a warehouse filter, `stock` is the quantity at that site and employees must be assigned there. Without the filter, admins see the default-site quantity and employees see the sum at assigned sites. The row's `warehouseId` identifies the default site when the caller can access it. Each row's `stockByWarehouse` contains only authorized balances. The array includes shared catalog products even when they have no stock at the requested site.

**Response 200** — array of:

```json
{
  "id": "22222222-2222-4222-8222-222222222201",
  "name": "Ceramic Pour-Over Kettle",
  "sku": "KTL-001",
  "category": "Kitchen",
  "price": 78.00,
  "priceCurrency": "USD",
  "stock": 42,
  "warehouseId": "11111111-1111-4111-8111-111111111101",
  "lowStockThreshold": 10,
  "images": ["https://example.com/kettle.jpg"],
  "units": {
    "baseUnit": "PIECE",
    "quantityPrecision": 0,
    "unitsPerCase": 12,
    "baseBarcode": "0004201",
    "caseBarcode": "0004202"
  }
}
```

`stock` is a JSON number in the SKU base unit. It is computed from the `inventory_balances` ledger view.

---

Product prices carry a `priceCurrency`. Creation accepts an optional code and defaults to the workspace base currency or USD when unset. PATCH preserves the recorded denomination unless the request supplies both a new `priceCurrency` and a `price`. The API rejects excess fractional digits. Workspace settings changes preserve existing catalog prices.

Product responses include a `units` object. `baseUnit` is `PIECE`, `KG`, or `L` and stays fixed after creation. `quantityPrecision` is 0 for pieces and 0 through 3 for measured units. When a product has a case, `unitsPerCase` is the number of base units in one case. The conversion must be positive, below 1,000,000,000, and representable at the product's quantity precision.

Barcodes are optional JSON strings of 1 to 128 printable ASCII characters without spaces. Each string identifies exactly one base or case unit within a workspace. Comparison preserves case and leading zeroes. A `caseBarcode` requires `unitsPerCase`. An attempt to reuse a barcode in the same workspace returns 422 with `BARCODE_ALREADY_EXISTS`.

### GET `/api/v1/products/search`

Any authenticated workspace member can page the shared catalog. Supply `page` (zero-based, default 0), `size` (1 to 100, default 50) and `sort` (`NAME` or `SKU`, default `NAME`). Sorting is case-insensitive ascending with a product ID tie-breaker. The response contains `content` (product rows), `page`, `size` and `total` (all matching rows). A page past the end has empty content. Each request reads a consistent snapshot. Changes between requests can move rows.

`search` matches a literal substring of the name or SKU, ignoring case. `category` matches the complete category, ignoring case. An optional `warehouseId` limits results to products whose default is that site or whose ledger has activity there, including a zero balance. An unassigned site returns 404 for employees. Without a site filter, shared catalog metadata is visible throughout the workspace. Staff see balances only at assigned sites and a hidden default site appears as null.

`lowStock=true` includes quantities at or below the product threshold. With a warehouse filter it uses that site's quantity. Without one it uses the default site for admins and the sum across assigned sites for employees. An employee with no assignments has no low-stock results.

### GET `/api/v1/products/by-barcode?barcode=0004202`

**Roles:** any authenticated user.

**Response 200** — an object with `product` (the matching `ProductResponse`), `kind` (`BASE` or `CASE`), and `baseUnitsPerScan` (1 for `BASE` or the configured conversion for `CASE`). A missing match in the caller's workspace returns 404. URL-encode the barcode when building the query. Pass an optional `warehouseId` to read the available stock at that location. Otherwise the returned stock is for the default warehouse.

### GET `/api/v1/products/{id}`

**Roles:** any authenticated user.

---

### POST `/api/v1/products`

**Roles:** admin, warehouse_manager, warehouse_worker.

**Body**

```json
{
  "name": "New Widget",
  "sku": "WDG-001",
  "category": "General",
  "price": 19.99,
  "priceCurrency": "USD",
  "warehouseId": "11111111-1111-4111-8111-111111111101",
  "lowStockThreshold": 5,
  "images": []
}
```

**Response 201** — `ProductResponse`.

Omitting `units` or sending `null` defaults to `PIECE` with precision 0 and no conversion or barcodes. Existing catalog items receive the same defaults. Unit metadata leaves the existing stock ledger quantities intact.

Opening stock is **not** set on create; record an `IN` stock movement separately.

---

### PATCH `/api/v1/products/{id}`

**Roles:** admin, warehouse_manager, warehouse_worker.

Partial update — all fields optional in body (same fields as create). Omitting `units` or sending `null` preserves its current values. Sending a `units` object replaces the complete configuration and requires the original `baseUnit` and an explicit `quantityPrecision`. Omit `unitsPerCase`, `baseBarcode`, or `caseBarcode`, or set any of them to `null`, to clear that field. Clearing `unitsPerCase` also requires omitting or clearing `caseBarcode` in the same request. A lower `quantityPrecision` is accepted only when it can represent all past movements for the SKU.

---

### DELETE `/api/v1/products/{id}`

**Roles:** admin only.

**Response 204** — no body.

---

## Warehouses

### GET `/api/v1/warehouses`

**Roles:** any authenticated user.

Pass `fresh=true` to read the caller’s currently permitted locations directly from the database before posting a movement.

**Response 200**

```json
[
  { "id": "11111111-1111-4111-8111-111111111101", "name": "Central Depot", "location": "Caracas, VE" }
]
```

---

### GET `/api/v1/warehouses/{id}`

**Roles:** any authenticated user.

---

### POST `/api/v1/warehouses`

**Roles:** admin.

**Body**

```json
{ "name": "South Annex", "location": "Building B" }
```

**Response 201** — `WarehouseResponse`.

---

### POST `/api/v1/warehouses/first`

**Roles:** admin.

Accepts the same body as warehouse creation. Returns **200** with the created `WarehouseResponse` when the workspace has no warehouses. When a warehouse already exists, returns the workspace's earliest warehouse. Concurrent setup requests for the same workspace return the same warehouse.

---

### PATCH `/api/v1/warehouses/{id}`

**Roles:** admin, warehouse_manager.

---

### DELETE `/api/v1/warehouses/{id}`

**Roles:** admin, warehouse_manager.

Blocked if warehouse has stock, movements, or is a product default warehouse.

**Response 204**.

---

## Stock movements

Movements are **immutable** (no update/delete). Corrections use a new `ADJUSTMENT`.

| Type | Warehouses | Extra fields | Effect |
| --- | --- | --- | --- |
| `IN` | `toWarehouseId` required; `fromWarehouseId` null | **`provider`** required (non-empty string) — external supplier | Increases stock at destination |
| `OUT` | `fromWarehouseId` required; `toWarehouseId` null | **`recipient`** required (non-empty string) — customer / third party | Decreases stock (409 if insufficient) |
| `TRANSFER` | both (must differ) | `provider` and `recipient` must be null | Moves qty between warehouses |
| `ADJUSTMENT` | exactly one of from/to | `provider` and `recipient` must be null | Increase (to) or decrease (from) |

`provider` and `recipient` are free-text columns on `stock_movements` (not warehouse FKs). POS checkout creates `OUT` rows with `recipient = "POS customer"`.

Send `qty` as a positive JSON number below 10,000,000,000, in the SKU's base unit. Pieces use whole quantities. A measured SKU accepts up to its configured number of fractional digits. For example, a SKU with `baseUnit: "KG"` and `quantityPrecision: 3` can receive `1.000` and issue `0.750`, leaving `0.250` on hand. A quantity that would need rounding returns HTTP 422 with `INVALID_QUANTITY`. Insufficient stock returns HTTP 409 with numeric `params.requested` and `params.available` in base units.

### GET `/api/v1/stock-movements`

**Roles:** any authenticated user.

**Query:** `productId`, `warehouseId`, `type`, `from`, `to` (ISO-8601 datetimes).

**Response 200**

```json
[
  {
    "id": "33333333-3333-4333-8333-333333333301",
    "type": "IN",
    "productId": "22222222-2222-4222-8222-222222222201",
    "productName": "Ceramic Pour-Over Kettle",
    "qty": 50,
    "fromWarehouseId": null,
    "toWarehouseId": "11111111-1111-4111-8111-111111111101",
    "provider": "Acme Steel Co.",
    "recipient": null,
    "userId": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3",
    "userName": "Jordan Lee",
    "timestamp": "2026-07-08T10:00:00Z",
    "note": "Initial receipt"
  },
  {
    "id": "33333333-3333-4333-8333-333333333302",
    "type": "OUT",
    "productId": "22222222-2222-4222-8222-222222222202",
    "productName": "Walnut Cutting Board",
    "qty": 2,
    "fromWarehouseId": "11111111-1111-4111-8111-111111111101",
    "toWarehouseId": null,
    "provider": null,
    "recipient": "BuildRight Contractors",
    "userId": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3",
    "userName": "Jordan Lee",
    "timestamp": "2026-07-09T14:00:00Z",
    "note": null
  }
]
```

**UI mapping:** for `IN`, display `provider` in the "From" column; for `OUT`, display `recipient` in the "To" column; warehouse columns show internal warehouse names for the other side.

---

### GET `/api/v1/stock-movements/{id}`

**Roles:** any authenticated user.

---

### Retrying stock movements and checkout

`POST /api/v1/stock-movements` and `POST /api/v1/transactions` accept an optional UUID in the `Idempotency-Key` header. Generate one key per intended posting. If the acknowledgement is lost, retry with the same key, authenticated operator and request body. The workspace retains the original successful 201 response. A different payload, operation or actor using the same key receives 409 `OPERATION_KEY_CONFLICT`. Revoked warehouse access prevents retrieval. Failed postings leave no saved result or partial stock changes. Omitting the header preserves the existing single-request contract.

### POST `/api/v1/stock-movements`

**Roles:** admin, warehouse_manager, warehouse_worker.

**Body (IN — receive from supplier)**

```json
{
  "type": "IN",
  "productId": "22222222-2222-4222-8222-222222222201",
  "qty": 10,
  "fromWarehouseId": null,
  "toWarehouseId": "11111111-1111-4111-8111-111111111101",
  "provider": "Acme Steel Co.",
  "recipient": null,
  "note": "Restock"
}
```

**Body (OUT — issue to customer)**

```json
{
  "type": "OUT",
  "productId": "22222222-2222-4222-8222-222222222202",
  "qty": 2,
  "fromWarehouseId": "11111111-1111-4111-8111-111111111101",
  "toWarehouseId": null,
  "provider": null,
  "recipient": "BuildRight Contractors",
  "note": null
}
```

**Body (ADJUSTMENT — add stock at one warehouse)**

```json
{
  "type": "ADJUSTMENT",
  "productId": "22222222-2222-4222-8222-222222222201",
  "qty": 5,
  "fromWarehouseId": null,
  "toWarehouseId": "11111111-1111-4111-8111-111111111101",
  "provider": null,
  "recipient": null,
  "note": "Cycle count found extra"
}
```

Returns **422** if `provider`/`recipient` are sent on the wrong type, missing when required, or if warehouse rules are violated.

**Response 201** — `StockMovementResponse` (same fields as list item above).

---

## Audit

Read-only append-only log.

### GET `/api/v1/audit`

**Roles:** any authenticated user.

**Query:** `entity`, `userId`, `from`, `to`.

**Response 200**

```json
[
  {
    "id": "44444444-4444-4444-8444-444444444401",
    "userId": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
    "userName": "Alex Owner",
    "action": "PRODUCT_CREATED",
    "entity": "product",
    "entityId": "22222222-2222-4222-8222-222222222201",
    "entityLabel": "Ceramic Pour-Over Kettle",
    "timestamp": "2026-07-08T10:05:00Z",
    "details": "KTL-001"
  }
]
```

| Field | Description |
| --- | --- |
| `userName` | Profile name of the actor (from `profiles.name`) |
| `entityLabel` | Human-readable target resolved by entity type: product name, warehouse name, user name, movement's product name, transaction total (`$124.50`), etc. Falls back to `details` or a short id if the record was deleted |
| `details` | Free-text context stored at write time (often SKU, email, or change summary) |

---

### GET `/api/v1/audit/{id}`

**Roles:** any authenticated user.

---

## Users

Admin-only except the authenticated self-service routes described below.

### `UserResponse`

```json
{
  "id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
  "name": "Alex Reyes",
  "email": "alex@acme.co",
  "role": "admin",
  "active": true,
  "emailConfirmed": null,
  "ecosystemId": "33333333-3333-4333-8333-333333333301",
  "ecosystemName": "Acme Demo"
}
```

| Field | Notes |
| --- | --- |
| `emailConfirmed` | Set on login/confirm-email responses; usually `null` on `/users` routes |
| `ecosystemId` | Tenant UUID — all list/detail queries are scoped to this id |
| `ecosystemName` | Display label from `ecosystems.name` (e.g. `"{ownerName}'s workspace"`) |

Provisioning staff sets `ecosystemId` to the admin's ecosystem automatically.

### GET `/api/v1/users`

**Roles:** admin.

---

### GET `/api/v1/users/me`

**Roles:** any authenticated user.

The profile includes a nullable `language` field. Existing and new employees start with no saved choice. Login and email confirmation return the same preference.

---

### PATCH `/api/v1/users/me/language`

Any authenticated employee can save their own interface language. Send `{"language":"es"}` or `{"language":"en"}`. The response is the updated user profile. A missing, null or unsupported language returns HTTP 400.

---

### GET `/api/v1/users/{id}`

**Roles:** admin.

---

### POST `/api/v1/users`

**Roles:** admin. Provisions a confirmed user (no email flow).

**Body**

```json
{
  "email": "new.worker@acme.co",
  "name": "New Worker",
  "password": "TempPass123!",
  "role": "warehouse_worker",
  "active": true
}
```

`role` cannot be `admin`. User can log in immediately.

**Response 201** — `UserResponse`.

---

### PATCH `/api/v1/users/{id}`

**Roles:** admin. Update `active` and/or `role` (not to `admin`).

---

### POST `/api/v1/users/me/step-down-admin`

**Roles:** admin (self only). Demote your own account to a non-admin role when at least two admins are active.

**Body**

```json
{ "role": "warehouse_manager" }
```

**Response 200** — `UserResponse` with the new role.

---

### POST `/api/v1/users/{id}/promote-admin`

**Roles:** admin.

---

### POST `/api/v1/users/{id}/reset-password`

**Roles:** admin.

**Body**

```json
{ "newPassword": "NewSecurePass123!" }
```

**Response 204**.

---

### POST `/api/v1/users/{id}/deactivate`

**Roles:** admin. Cannot deactivate the last active admin.

---

### POST `/api/v1/users/{id}/reactivate`

**Roles:** admin.

---

### DELETE `/api/v1/users/{id}`

**Roles:** admin. Permanently removes a non-admin user (Supabase auth + profile + role). Cannot delete admins, yourself, or cashiers with POS transaction history.

**Response 204**.

---

## Settings

Workspace configuration **per ecosystem** (tax, receipts, business mode). Persisted in `workspace_settings` (one row per `ecosystem_id`).

| Method | Path | Roles | Description |
| --- | --- | --- | --- |
| GET | `/api/v1/settings` | authenticated | Workspace settings |
| PATCH | `/api/v1/settings` | admin | Partial update |

### GET `/api/v1/settings`

**Roles:** any authenticated user (cashiers need tax rate for cart/receipts). Unauthenticated requests → **401** (no settings payload, including `contactEmail`).

**Response 200**

```json
{
  "businessName": "ProdWatch Demo Co.",
  "contactEmail": "ops@prodwatch.app",
  "taxRate": 0.16,
  "taxLabel": "VAT",
  "receiptFooter": "Thank you for your purchase!",
  "receiptLogoUrl": null,
  "businessMode": "auto",
  "businessCountry": "VE",
  "baseCurrency": "VES",
  "businessTimeZone": "America/Caracas",
  "salesEnabled": true,
  "updatedAt": "2026-07-15T12:00:00Z"
}
```

| Field | Description |
| --- | --- |
| `taxRate` | Decimal fraction `0`–`1` (e.g. `0.16` = 16%) |
| `businessMode` | `auto` \| `single` \| `multi` — inventory/POS location UX preference |
| `businessCountry` | Operating country (`DE` or `VE`). Defaults to `null` until selected. |
| `baseCurrency` | Uppercase ISO 4217 currency with defined minor units (for example `EUR`, `VES` or `USD`). Defaults to `null`. Amounts on historical sales without a recorded currency retain an unknown denomination. |
| `businessTimeZone` | IANA time zone ID such as `Europe/Berlin` or `America/Caracas`. Defaults to `null`. |
| `salesEnabled` | Workspace sales preference. Defaults to `true` for new and existing workspaces. |

### PATCH `/api/v1/settings`

**Roles:** admin.

**Body:** partial update — omitted/`null` fields are unchanged.

```json
{
  "taxRate": 0.10,
  "taxLabel": "GST"
}
```

**Validation:** `taxRate` 0–1; `contactEmail` valid email when set; `receiptLogoUrl` http/https URL when set; `businessMode` one of `auto`, `single`, `multi`.

**Response 200** — full `SettingsResponse` after save. Writes `SETTINGS_UPDATED` audit entry.

On first access per ecosystem, if no row exists the server bootstraps defaults using `POS_TAX_RATE` (env fallback, default `0.16`).

New sign-ups get a fresh settings row when they first open Settings or when POS reads tax rate.

---

### GET `/api/v1/settings/currencies`

Authenticated users receive the supported denominations sorted by code, for example `[{"code":"JPY","minorUnits":0}, ...]`. The registry uses the published [SIX ISO 4217 List One](https://www.six-group.com/dam/download/financial-information/data-center/iso-currrency/lists/list-one.xml) with defined numeric minor units and retains monetary codes supported by the Java runtime for backward compatibility. Country and language settings do not filter this list.

## Transactions (POS)

Tax rate comes from **workspace settings** (`GET /api/v1/settings`). `POS_TAX_RATE` seeds the row on first bootstrap only. Server validates line prices against the product catalog and recalculates tax/total.

Checkout creates one **`OUT`** stock movement per line. Stock is deducted from **`warehouseId` on each cart item** when present; otherwise from `POS_WAREHOUSE_ID` (if configured) or the product's default warehouse. Each persisted line item stores `warehouseId` in transaction JSON so refunds and voids restore stock to the correct warehouse.

Cart quantities use the same base-unit and SKU precision rules as stock movements. Existing integer cart lines remain readable. Checkout multiplies exact quantities by the current prices, rounds the combined subtotal to the currency's minor units using half-up rounding, then computes and rounds tax on that subtotal.

### GET `/api/v1/transactions`

**Roles:** admin, warehouse_manager, cashier.

**Query:** `cashierId`, `status` (`completed` \| `refunded` \| `void`), `from`, `to`.

---

### GET `/api/v1/transactions/{id}`

**Roles:** admin, warehouse_manager, cashier.

**Response 200**

```json
{
  "id": "55555555-5555-4555-8555-555555555501",
  "items": [
    {
      "productId": "22222222-2222-4222-8222-222222222202",
      "name": "Walnut Cutting Board",
      "sku": "WCB-220",
      "qty": 2,
      "unitPrice": 54.50,
      "warehouseId": "11111111-1111-4111-8111-111111111101"
    }
  ],
  "currency": "USD",
  "subtotal": 109.00,
  "tax": 17.44,
  "total": 126.44,
  "cashierId": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4",
  "cashierName": "Sam Rivera",
  "status": "completed",
  "timestamp": "2026-07-08T12:00:00Z"
}
```

| Field | Description |
| --- | --- |
| `cashierName` | Cashier profile name (display); `cashierId` remains the UUID FK |
| `items[].warehouseId` | Warehouse stock was drawn from; `null` on legacy rows (refund uses default/POS warehouse) |

---

### POST `/api/v1/transactions`

**Roles:** admin, cashier. Checkout — creates transaction + OUT movements per line.

**Body**

```json
{
  "items": [
    {
      "productId": "22222222-2222-4222-8222-222222222202",
      "name": "Walnut Cutting Board",
      "sku": "WCB-220",
      "qty": 2,
      "unitPrice": 54.50,
      "warehouseId": "11111111-1111-4111-8111-111111111101"
    },
    {
      "productId": "22222222-2222-4222-8222-222222222201",
      "name": "Ceramic Pour-Over Kettle",
      "sku": "KTL-001",
      "qty": 1,
      "unitPrice": 78.00,
      "warehouseId": "11111111-1111-4111-8111-111111111102"
    }
  ],
  "currency": "USD",
  "subtotal": 187.00,
  "tax": 29.92,
  "total": 216.92
}
```

Supply the optional top-level `currency` to confirm the denomination the cashier saw. Every product must have the same recorded currency. The server sums catalog line amounts and rounds tax once, half up, to that currency's minor units. The response snapshots the sale currency across subsequent settings changes, refunds, and voids. Legacy receipts return `currency: null`. Checkout returns HTTP 422 with `CART_PRICE_CHANGED` for stale or mixed denominations, SKU changes, or price mismatches, and `SALES_DISABLED` when the workspace disables sales.

A single checkout may include lines from **multiple warehouses**. `warehouseId` per line is optional; omit only when `POS_WAREHOUSE_ID` or default-warehouse fallback is intended.

**Response 201** — `TransactionResponse`. Returns **409** on oversell at the resolved warehouse for any line.

---

### POST `/api/v1/transactions/{id}/refund`

**Roles:** admin. Restores stock; sets status `refunded`.

---

### POST `/api/v1/transactions/{id}/void`

**Roles:** admin. Restores stock; sets status `void`.

---

## Opening stock preview

`POST /api/v1/opening-imports/preview` accepts an authenticated admin, warehouse manager or warehouse worker. Preview reads the caller's workspace catalog and locations and calculates the stock each row represents. Repeating a preview creates no stock movements.

Send a JSON object with a `sheet` string containing UTF-8 tab-separated text. The first line names the columns. Use a header for at least one product identifier (`sku` or `barcode`) and headers for `warehouseId`, `unit` and `quantity`. A row can contain both identifiers when they resolve to the same product. Identifiers match exact text, including leading zeroes. Extra columns are ignored. Keep each cell on one line without embedded tabs. The service supports LF or CRLF and an optional byte order mark. Each file can contain up to 5,000 physical data lines and 2,000,000 characters.

```json
{
  "sheet": "sku\tbarcode\twarehouseId\tunit\tquantity\n00123\t0008\t11111111-1111-4111-8111-111111111111\tCASE\t2"
}
```

Replace the example ID with a warehouse ID from the current workspace. Use the product's base unit (`PIECE`, `KG` or `L`) or `CASE` for a configured case conversion. A barcode must identify the specified base or case unit. Enter positive decimal quantities with a dot, no grouping, and up to the SKU's configured precision. Cases use whole counts. When exporting a spreadsheet, format SKU and barcode columns as text before entering their values.

Custom headers can be mapped by providing a `columns` object, for example `{"sku":"Artículo","barcode":"Código","warehouseId":"Almacén","unit":"Unidad","quantity":"Cantidad"}`. Omit an unused product identifier from the mapping. Map every required column when sending a custom mapping.

HTTP 200 returns `previewId`, `valid`, and ordered `rows`. Each row includes its one-based physical `rowNumber`, original input values, resolved product and warehouse IDs, `resolvedSku`, `warehouseName`, `baseUnit`, `baseQuantity`, and `errors`. For two cases containing 2.250 kg each, `baseQuantity` is 4.500. An invalid row has no base quantity. Errors include `COLUMN_COUNT`, `PRODUCT_REQUIRED`, `UNKNOWN_SKU`, `UNKNOWN_BARCODE`, `PRODUCT_MISMATCH`, `UNKNOWN_WAREHOUSE`, `INVALID_UNIT`, `BARCODE_UNIT_MISMATCH` and `INVALID_QUANTITY`. Empty lines retain their place in subsequent row numbers. Malformed headers, mappings or sheet dimensions return HTTP 422 with `INVALID_OPENING_SHEET`; request-body validation can return HTTP 400. The opaque preview ID identifies the workspace, submitted sheet, mapping and resolved rows.

### Confirm or retrieve opening stock

`POST /api/v1/opening-imports/apply` accepts the same inventory roles as preview. Supply `importKey` (a UUID chosen once by the client), `previewId`, and `source` (the original preview request including any mapped columns). Confirming a valid preview posts one positive adjustment per row, including the warehouse, measured base quantity and submitting user. The receipt, adjustments and source-row links commit together.

A successful submission or identical retry returns HTTP 200 with `{"importKey":"…","previewId":"…","postedRows":2}`. Retain the key through network retries. `GET /api/v1/opening-imports/{importKey}` returns the same receipt within its workspace and returns 404 for an unknown key. A completed retry can retrieve its receipt after catalog changes.

HTTP 409 codes include `IMPORT_KEY_CONFLICT` for a key reused with different input, `STALE_OPENING_PREVIEW` when the reviewed sheet or its catalog resolution has changed, and `PREVIEW_ALREADY_APPLIED` when another key already posted the same preview. A preview with row errors returns HTTP 422 and leaves balances unchanged.

## Rate limiting

Per-endpoint limits are defined in `src/main/resources/core_specs/configuration/config_file.json` (e.g. products: 60/min). Exceeded limits return **429**.

---

## Related docs

- [`README.md`](README.md) — setup, env vars, Docker, Render
- [`docs/DATABASE_SCHEMA.md`](../docs/DATABASE_SCHEMA.md) — Postgres schema reference
- [`docs/SUPABASE_SETUP.md`](../docs/SUPABASE_SETUP.md) — Supabase project configuration
- [`frontend/README.md`](../frontend/README.md) — frontend deploy and CORS

## Physical inventory counts

Inventory admins, warehouse managers and warehouse workers can start and finalize a count for one SKU and warehouse. Inspectors can also read counts. All requests use the caller's workspace.

- `POST /api/v1/stock-counts` with `{productId, warehouseId}` starts the count and freezes the expected base quantity and ledger position. The response is `{count, review: {quantity, cutoff}}`.
- `GET /api/v1/stock-counts/{id}` returns the original count and current review snapshot. A changed cutoff means a receipt, issue, transfer or correction occurred during counting, even when the net quantity stayed the same.
- `GET /api/v1/stock-counts/{id}/movements?page=0&size=25` returns intervening movements with signed base quantity, actor, timestamp and ledger position. Finished counts return only activity through the reviewed cutoff.
- `POST /api/v1/stock-counts/{id}/finalize` with `{reviewedCutoff, countedQuantity, reason}` finalizes against the reviewed snapshot. Enter the physical quantity after reviewing intervening movements and recounting. Zero is permitted, and the SKU's precision applies. A nonempty reason of up to 240 characters is required. A 409 `STALE_STOCK_COUNT` requires another review. An identical retry returns the saved result. Changed input on a completed count returns 409 `COUNT_ALREADY_FINALIZED`.
- `GET /api/v1/stock-counts?page=0&size=25` returns newest-first workspace history. Both paged endpoints return `{content,page,size,total}` and support up to 100 records per page.

Each count includes its SKU, name, base unit and precision, warehouse, opening employee and timestamp, original expected quantity and cutoff. A completed count also includes the finalizing employee and timestamp, reviewed cutoff, expected and counted quantities, reason, and any adjustment movement ID. Variance is counted minus expected. A match produces no stock movement. Corrections are new movements and preserve prior inventory history.

### Employee warehouse assignments

An active workspace administrator can read `GET /api/v1/users/{id}/warehouse-assignments`. The response contains `workspaceWide` and `warehouseIds`. An administrator has workspace-wide access independently of assigned IDs. Employees begin with an empty list, including employees present before the migration.

`PATCH /api/v1/users/{id}/warehouse-assignments` replaces an employee's entire selection. Supply the previously read `expectedWarehouseIds` and the desired `warehouseIds` as arrays of UUIDs. An empty selection clears all assignments. Repeating an already-applied selection succeeds. A stale selection returns 409 with `WAREHOUSE_ASSIGNMENTS_CHANGED`; reload before submitting again. Requests for employees or warehouses outside the workspace return 404. Administrators retain workspace-wide access and cannot be restricted through this endpoint.

## Warehouse scope

A workspace administrator can create locations and assign employees through Users & Roles. Each request uses the employee's current assigned locations. Newly provisioned and existing staff start with none. Employees can read shared SKU metadata. A product's `warehouseId` is null if its default is outside the caller's assignments. Query `/products?warehouseId=…` or the barcode endpoint with an assigned site for that location's exact stock. Product responses include `stockByWarehouse`, a map of recorded balances visible to the caller. Without a site parameter, `stock` sums assigned balances for employees; an administrator's unfiltered `stock` retains the product default-location balance.

Requests for an unassigned warehouse or a site-bound record outside scope return 404. Counts and audit lists, their totals and direct lookups use the same scope. Opening-import previews report an unavailable location as unknown. Every imported site, sale line or transfer endpoint must be assigned to read the complete receipt or movement or to submit the operation. Legacy sales without identified sites and audit events without provable site attribution remain administrator-only. An administrator retains access to all workspace records. Raw Supabase product rows include a default-site identifier and are therefore visible to an authenticated client only when that site is permitted. Use the Spring product endpoints for the complete shared catalog.

## Warehouse shipments

Use `/api/v1/shipments` for goods that leave one warehouse before they arrive at another. Ordinary `TRANSFER` postings still update both locations immediately.

| Method and path under /shipments | Input | Result |
| --- | --- | --- |
| GET /destinations | Required query parameter `fromWarehouseId` | Other warehouses in the workspace as `[{id,name}]`. The caller needs posting rights at the source. |
| POST / | `{productId,fromWarehouseId,toWarehouseId,qty,reason?}` | Dispatch and subtract from source on hand. |
| POST /{id}/receipts | `{qty,reason?}` | Receive at destination and increase its on-hand balance. A subsequent resolution requires a reason. |
| POST /{id}/losses | `{qty,reason}` | Record loss at destination and reduce transit with no on-hand posting. |
| GET / | Optional query parameter `warehouseId` | Array of newest-first summaries for shipments touching an authorized warehouse. An explicit filter requires permission at that site. |
| GET /{id} | | Current summary and complete shipment history for either participating site. |

Administrators, warehouse managers, warehouse workers and inspectors can read scoped shipment history. Administrators, managers and workers can post shipments. Every write requires a UUID `Idempotency-Key` and returns HTTP 201 with `{shipment,events}`. Retry the same payload with the original key to obtain the original result, including after a later resolution. GET the detail for current progress. Changed requests or actors sharing a key return 409. Current assignment at the actual posting site is required on each write and replay. Quantities use the SKU's base unit and precision. Reasons accept up to 240 characters. Attempting to resolve more than the outstanding amount returns 422 with `SHIPMENT_QUANTITY_EXCEEDED`. Missing reasons on losses and follow-up receipts return 422 with `SHIPMENT_REASON_REQUIRED`.

Each summary contains `id, productId, productName, fromWarehouseId, fromWarehouseName, toWarehouseId, toWarehouseName, dispatchedQty, receivedQty, lostQty, inTransitQty, dispatchedAt`. Transit equals dispatched minus received minus lost. Each chronological event contains `id, type, qty, reason, actorId, createdAt, movementId`. Event types are `DISPATCH`, `RECEIPT` and `LOSS`. Dispatch and receipt reference the actual ledger postings. Loss carries a null movement ID.

## Inventory ledger reports

`GET /api/v1/stock-movements/report` returns one row per SKU and warehouse with ledger history through the cutoff. It supports administrators, managers, warehouse workers and inspectors. Administrators see their workspace. Other readers see legs posted to their currently assigned warehouses. An explicit unauthorized site returns 404. A transfer across the authorization boundary reveals only the local leg.

| Parameter | Meaning |
| --- | --- |
| `businessDay` | Optional ISO date in the configured workspace time zone (UTC for an unconfigured workspace). Defaults to the day of `asOf`. |
| `asOf` | Optional ISO instant, inclusive, up to the current time. A historical business day ends just before the next local midnight, including on DST changes. |
| `cutoff` | UUID returned by the first request. Supply it instead of `businessDay` and `asOf` for subsequent pages, drills and downloads. |
| `warehouseId`, `productId` | Optional filters, shared by all three endpoints. |
| `page`, `size` | Zero-based page and page size from 1 to 100 (default 50). The CSV contains all matching rows. |

The summary returns `cutoff`, `businessDay`, `businessTimeZone`, `asOf`, `items`, `page`, `size`, `total` (matching SKU/site rows) and `totals` (all matching rows grouped by base unit). Each row contains `productId`, `sku`, `productName`, `warehouseId`, `warehouseName`, `baseUnit`, `opening`, `movement`, `closing` and `inTransit`. Totals contain the same four quantities and the base unit. Quantities are exact decimal strings. Opening is the on-hand balance before local midnight. Movement is the signed change during that business day through the cutoff. Closing is their sum. Shipment dispatch assigns in-transit quantity to its destination exactly once. A receipt moves it to destination on-hand at the receipt posting's timestamp. A loss reduces only transit.

`GET /api/v1/stock-movements/report/movements` returns the day's individual site legs with the same page and cutoff metadata. Each item contains `id`, `productId`, `warehouseId`, `baseUnit`, `kind`, `occurredAt`, `onHandDelta` and `inTransitDelta`. A cross-site transfer or dispatch can produce two legs with the same ID at different sites. Pass the selected product, warehouse and cutoff to reconcile a summary row.

`GET /api/v1/stock-movements/report/export.csv` streams UTF-8 CSV in the same SKU/site order as the summary, with exact numeric columns, quoted text and formula-leading text prefixed with an apostrophe. The response includes `X-Report-Cutoff`. Reuse the dashboard cutoff for a matching export.

A cutoff pins committed movements and shipment losses as well as the regional day boundaries. New or initially uncommitted backdated postings appear in a newly requested report. Location access is checked again on each request, and the displayed SKU and location labels are current. Each cutoff belongs to its original workspace and user, expires after 24 hours and returns 404 when unavailable. Request a new report to refresh it. Each new cutoff removes up to 128 expired records.
