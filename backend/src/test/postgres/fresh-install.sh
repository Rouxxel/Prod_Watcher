#!/usr/bin/env bash
# Run after ./gradlew bootJar. Requires Docker Compose v2 or newer.
set -euo pipefail
if (( $# > 1 )) || [[ -n "${1:-}" && "$1" != "--check-pool-recovery" && "$1" != "--check-upgrade" && "$1" != "--benchmark-catalog" && "$1" != "--check-workbook" && "$1" != "--check-pdf" && "$1" != "--check-restore" && "$1" != "--check-warehouse-address-upgrade" && "$1" != "--check-settlement-reports" && "$1" != "--check-best-sellers" ]]; then
    echo "Usage: $0 [--check-upgrade|--check-pool-recovery|--benchmark-catalog|--check-workbook|--check-pdf|--check-restore|--check-warehouse-address-upgrade|--check-settlement-reports|--check-best-sellers]" >&2
    exit 2
fi
cd "$(dirname "$0")"
[[ -f ../../../build/libs/app.jar ]] || { echo "Build backend/build/libs/app.jar first" >&2; exit 1; }
compose=(docker compose -p "prodwatch-test-$$-$RANDOM" -f compose.yaml)
if [[ "${1:-}" == "--check-restore" ]]; then
    : "${PRODWATCH_RESTORE_EVIDENCE:?Set PRODWATCH_RESTORE_EVIDENCE to a new absolute evidence directory}"
    compose+=(-f compose.recovery.yaml)
fi
trap '"${compose[@]}" down -v >/dev/null' EXIT
export PRODWATCH_FIXTURE_JWT_SECRET
PRODWATCH_FIXTURE_JWT_SECRET=$(openssl rand -hex 32)
sql() { "${compose[@]}" exec -T db psql -XAtq -v ON_ERROR_STOP=1 -U postgres -d postgres "$@"; }

"${compose[@]}" up -d --wait db
# The database image includes Supabase Auth. These two Storage API tables supply
# the bucket and object contract used by the application migrations.
"${compose[@]}" exec -T db psql -Xq -v ON_ERROR_STOP=1 -U supabase_admin -d postgres <<'SQL'
CREATE TABLE storage.buckets (
    id text PRIMARY KEY, name text NOT NULL, public boolean, file_size_limit bigint, allowed_mime_types text[]
);
CREATE TABLE storage.objects (id uuid PRIMARY KEY, bucket_id text REFERENCES storage.buckets, name text);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA storage TO postgres;
ALTER TABLE storage.buckets OWNER TO postgres;
ALTER TABLE storage.objects OWNER TO postgres;
SQL

start_api() {
    "${compose[@]}" "$@" up -d --force-recreate --wait --wait-timeout 150 api || {
        "${compose[@]}" "$@" logs --tail 140 api >&2
        return 1
    }
}
history() { sql -c "SELECT row_to_json(h) FROM public.flyway_schema_history h ORDER BY installed_rank"; }

if [[ "${1:-}" == "--check-warehouse-address-upgrade" ]]; then
    source ./measured-stock.sh
    source ./warehouse-addresses.sh
    check_warehouse_address_upgrade
    exit 0
fi

workspace_data() {
    # Compare every pre-V27 field, including IDs, timestamps and tenant links.
    sql -c "SELECT to_jsonb(w) - ARRAY['business_country','base_currency','business_time_zone','sales_enabled','accepted_tender_currencies','tender_exchange_policy']
            FROM public.workspace_settings w ORDER BY id"
}
financial_data() {
    # Compare all legacy fields. Cast widened numeric values to their original scale for text comparison.
    sql -c "SELECT (to_jsonb(p) - ARRAY['price_currency','base_unit','quantity_precision','units_per_case','tax_category_code','price_convention'])
            || jsonb_build_object('price', price::numeric(12,2))
            FROM public.products p ORDER BY id"
    sql -c "SELECT (to_jsonb(t) - ARRAY['currency','payment']) || jsonb_build_object(
            'subtotal', subtotal::numeric(12,2), 'tax', tax::numeric(12,2), 'total', total::numeric(12,2))
            FROM public.transactions t ORDER BY id"
}
legacy_history() {
    sql -c "SELECT row_to_json(h) FROM public.flyway_schema_history h
            WHERE installed_rank <= (SELECT installed_rank FROM public.flyway_schema_history WHERE version = '26')
            ORDER BY installed_rank"
}
row_counts() {
    sql <<'SQL'
SELECT format('SELECT %L, count(*) FROM %I.%I', tablename, schemaname, tablename)
FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename
\gexec
SQL
}
if [[ "${1:-}" == "--check-upgrade" ]]; then
    start_api -f compose.v26.yaml
    [[ "$(sql -c 'SELECT version FROM public.flyway_schema_history ORDER BY installed_rank DESC LIMIT 1')" == 26 ]]
    sql < ../../../../migrations/fixtures/postgres/seed-workspace.sql
    legacy_migrations=$(history)
    legacy_rows=$(workspace_data)
    legacy_money=$(financial_data)
    legacy_movements=$(sql -c 'SELECT to_jsonb(m) FROM public.stock_movements m ORDER BY id')
    start_api
    migrated_history=$(legacy_history)
    [[ "$legacy_migrations" == "$migrated_history" ]] || { echo 'Upgrade changed prior Flyway history' >&2; exit 1; }
    [[ "$legacy_money" == "$(financial_data)" ]] || { echo 'Upgrade changed financial records' >&2; exit 1; }
    [[ "$legacy_movements" == "$(sql -c "SELECT to_jsonb(m) - ARRAY['ledger_position','report_xid'] FROM public.stock_movements m ORDER BY id")" ]] \
        || { echo 'Upgrade changed historical stock movements' >&2; exit 1; }
    migrated_rows=$(workspace_data)
    [[ "$legacy_rows" == "$migrated_rows" ]] || { echo 'Upgrade changed pre-V27 workspace data' >&2; exit 1; }
elif [[ "${1:-}" == "--check-settlement-reports" ]]; then
    start_api -f compose.v43.yaml
    [[ "$(sql -c 'SELECT version FROM public.flyway_schema_history ORDER BY installed_rank DESC LIMIT 1')" == 43 ]]
    sql < ../../../../migrations/fixtures/postgres/seed-workspace.sql
    previous_history=$(history)
    previous_sales=$(financial_data)
    start_api
    [[ "$previous_history" == "$(sql -c "SELECT row_to_json(h) FROM flyway_schema_history h
        WHERE installed_rank <= (SELECT installed_rank FROM flyway_schema_history WHERE version = '43') ORDER BY installed_rank")" ]]
    [[ "$previous_sales" == "$(financial_data)" ]]
else
    start_api
    sql < ../../../../migrations/fixtures/postgres/seed-workspace.sql
fi

sql < ../../../../migrations/fixtures/postgres/assert-migrated.sql
before_history=$(history)
before_counts=$(row_counts)
start_api
sql < ../../../../migrations/fixtures/postgres/assert-migrated.sql
after_history=$(history)
after_counts=$(row_counts)
[[ "$before_history" == "$after_history" ]] || { echo 'Restart changed Flyway history' >&2; exit 1; }
[[ "$before_counts" == "$after_counts" ]] || { echo 'Restart changed table row counts' >&2; exit 1; }
echo 'Migration, database health, Flyway history and row counts passed.'
printf 'Flyway V26 onward: %s\n' "$(sql -c "SELECT string_agg(version, ', ' ORDER BY installed_rank) FROM flyway_schema_history
    WHERE installed_rank >= (SELECT installed_rank FROM flyway_schema_history WHERE version = '26')")"

sql < ../../../../migrations/fixtures/postgres/tax-categories.sql
echo 'Workspace tax category constraints and historical receipt checks passed.'

sql < ../../../../migrations/fixtures/postgres/regional-shop-fixtures.sql
echo 'Regional shop fixture checks passed.'

source ./measured-stock.sh
source ./settlement-reports.sh
if [[ "${1:-}" == "--check-best-sellers" ]]; then
    source ./best-sellers.sh
    check_best_sellers
    exit 0
fi
if [[ "${1:-}" == "--check-settlement-reports" ]]; then
    check_settlement_reports
    echo 'V43 upgrade, reporting periods, scoped totals, concurrent close and immutable reprint passed.'
    exit 0
fi
if [[ "${1:-}" == "--check-workbook" || "${1:-}" == "--check-pdf" ]]; then
    source ./inventory-workbook.sh
    check_inventory_workbook "$1"
    exit 0
fi
check_measured_stock
echo 'Measured stock and checkout fixture checks passed.'

source ./opening-import.sh
check_opening_import
echo 'Opening import concurrency, interruption, committed row reconciliation and isolation checks passed.'


source ./physical-count.sh
check_physical_count
echo 'Physical count cutoff, reconciliation, duplicate finalization and tenant checks passed.'

source ./warehouse-assignments.sh
check_warehouse_assignments
echo 'Employee warehouse assignment checks passed.'

source ./posting.sh
check_posting
echo 'Atomic stock and checkout replay checks passed.'

source ./shipments.sh
check_shipments
echo 'Shipment dispatch, partial receipt, resolution, scope and concurrent replay checks passed.'

source ./catalog-benchmark.sh
check_shipment_catalog_page
echo 'Warehouse-scoped catalog paging and shipment balances passed.'

source ./sale-quote.sh
check_sale_quote
echo 'Mixed-rate sale quote, acceptance, stale quote and receipt checks passed.'

source ./sale-tenders.sh
check_sale_tenders
echo 'Split tender, change, corrected rates and atomic checkout replay checks passed.'


source ./inventory-report.sh
check_inventory_report
echo 'Scoped ledger reports, snapshot cutoffs and CSV checks passed.'
source ./external-sales.sh
check_external_sales
echo 'External sale replay, reference scoping, stock and settlement correction checks passed.'
check_settlement_reports
echo 'Scoped sales periods, concurrent close and immutable reprint passed.'
if [[ "${1:-}" == "--check-pool-recovery" ]]; then
    source ./pool-recovery.sh
    check_pool_recovery
fi

if [[ "${1:-}" == "--benchmark-catalog" || "${1:-}" == "--check-restore" ]]; then
    check_catalog_benchmark
fi

if [[ "${1:-}" == "--check-restore" ]]; then
    source ./restore-rehearsal.sh
    check_restore_rehearsal
fi

source ./inventory-workbook.sh
check_inventory_workbook

source ./product-sku.sh
check_product_sku
echo 'Automatic SKU concurrency, explicit SKU feedback and history preservation passed.'

source ./product-categories.sh
check_product_categories
echo 'Category discovery, legacy filters, workspace isolation and concurrent writes passed.'

source ./supplier-part-references.sh
check_supplier_part_references
echo 'Supplier part round trips, concurrent uniqueness, workspace isolation and legacy edits passed.'
