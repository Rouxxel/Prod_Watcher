# Phase 8 — Database verification

The Phase 8 counts and checklist below document the early Supabase demo snapshot. Use the current workflow for a refreshed Acme Demo workspace.

---

## Quick steps to finish verification

1. Start the backend against a development Supabase project with Auth and Storage provisioned. Let Flyway apply the current migration chain.
2. Follow the [Acme Demo seed setup](../backend/scripts/README.md) to provision the accounts and post activity through the backend.
3. Use the [disposable seed fixture](../backend/src/test/postgres/verify-demo-seed.py) to verify replay, role scope, ledger, receipt, costing and settlement on the packaged application.

---

## Historical Phase 8 sources

| Table / view | Populated when |
| --- | --- |
| `warehouses`, `products` | Migration `V12__seed_data.sql` |
| `profiles` | Auth user created → trigger |
| `user_roles` | Seed script or manual SQL |
| `stock_movements`, `audit_entries`, `transactions` | Historical `seed_demo_activity()` RPC |
| `inventory_balances` | View over `stock_movements` |

See [`backend/scripts/README.md`](../backend/scripts/README.md).

---

## Historical row counts

| Entity | Count |
| --- | --- |
| warehouses | 3 |
| products | 12 |
| profiles | 6 |
| user_roles | 6 |
| stock_movements | 19 |
| audit_entries | 6 |
| transactions | 2 |

---

## Historical stock snapshot

| SKU | Stock |
| --- | --- |
| KTL-001 | 42 |
| WCB-220 | 6 |
| APR-CHR | 0 |
| TMP-58 | 24 |
| MUG-S4 | 88 |
| CBC-1L | 4 |
| CIS-10 | 17 |
| TEA-BMB | 31 |
| VAS-HT1 | 9 |
| WTB-77 | 12 |
| CDL-BW3 | 60 |
| MLK-350 | 2 |

Query: section 7 in `verify-database.sql`.

---

## Phase 8 checklist

### Schema

| Item | How to verify |
| --- | --- |
| Migrations apply cleanly | V1–V12 applied in SQL Editor or via Flyway on `bootRun` |
| Enums match frontend types | `verify-database.sql` §3 |
| Foreign keys | `verify-database.sql` §9 |
| No `stock` on `products` | `verify-database.sql` §2 |

### Security

| Item | How to verify |
| --- | --- |
| RLS on all tables | `verify-database.sql` §4 |
| Roles in `user_roles` | `verify-database.sql` §5 |
| `has_role()` works | `verify-database.sql` §6 |
| Devon inactive | `is_active_user` = false; Auth ban in Dashboard |
| Auth redirect URLs | [`SUPABASE_SETUP.md`](SUPABASE_SETUP.md) |
| Bootstrap sign-up guard |
| Admin-provisioned skip confirm | Seed script uses `email_confirm: true` |

### Data

| Item | How to verify |
| --- | --- |
| Warehouses + products | `verify-database.sql` §1 |
| Movements, audit, transactions | §1 counts = 19 / 6 / 2 |
| Stock matches mock | §7 all `matches_mock = true` |
| Audit append-only | §8 — only SELECT policy on `audit_entries` |

### Tooling

| Item | Status |
| --- | --- |
| Flyway on backend startup | Wired in `application.properties` + JDBC (needs valid `DATABASE_URL`) |
| Backend connects via `DATABASE_URL` | `spring.datasource.url=${DATABASE_URL}` |
| Frontend auth via Java API |

---

## Flyway + manual SQL Editor

Follow the [active Flyway migration guide](../backend/src/main/resources/db/migration/README.md) for new and existing installations.

---

## Troubleshooting

| Problem | Action |
| --- | --- |
| Demo activity missing | Check the development seed configuration and rerun the supported activity workflow |
| Flyway fails on boot | Fix `DATABASE_URL`; use the Session Pooler host and ensure the password/project ref are correct |
| Current demo counts differ from the historical table | Verify the refreshed seed with its disposable fixture |
