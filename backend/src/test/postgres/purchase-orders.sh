#!/usr/bin/env bash
# Run after ./gradlew bootJar. Uses an isolated Compose project with no published ports.
set -euo pipefail
cd "$(dirname "$0")"
[[ -f ../../../build/libs/app.jar ]] || { echo "Build backend/build/libs/app.jar first" >&2; exit 1; }
compose=(docker compose -p "prodwatch-purchase-orders-$$-$RANDOM" -f compose.yaml)
results=$(mktemp -d)
trap 'rm -f -- "$results/first" "$results/second"; rmdir -- "$results"; "${compose[@]}" down -v >/dev/null' EXIT
export PRODWATCH_FIXTURE_JWT_SECRET
PRODWATCH_FIXTURE_JWT_SECRET=$(openssl rand -hex 32)
source ./measured-stock.sh

sql() { "${compose[@]}" exec -T db psql -XAtq -v ON_ERROR_STOP=1 -U postgres -d postgres "$@"; }

start_api() {
    "${compose[@]}" "$@" up -d --force-recreate --wait --wait-timeout 150 api || {
        "${compose[@]}" "$@" logs --tail 100 api >&2
        return 1
    }
}

request() {
    local expected=$1 response status
    shift
    response=$("${compose[@]}" exec -T api curl -sS -w '\n%{http_code}' \
        -H "Authorization: Bearer $token" -H 'Content-Type: application/json' "$@")
    status=${response##*$'\n'}
    body=${response%$'\n'*}
    if [[ "$status" != "$expected" ]]; then
        printf 'Expected HTTP %s at %s, obtained %s with %s\n' "$expected" "$1" "$status" "$body" >&2
        if [[ "$status" == 500 ]]; then
            "${compose[@]}" logs --tail 100 api | grep -E 'Unhandled exception|ERROR:|Position:' >&2 || true
        fi
        return 1
    fi
}

order_id() { sed -nE 's/^\{"order":\{"id":"([^"]+)".*/\1/p' <<< "$body"; }
key() { printf '00000000-0000-4000-a049-%012d' "$1"; }

tenant=00000000-0000-4000-a000-000000000001
admin=00000000-0000-4000-a000-000000000003
site=00000000-0000-4000-a000-000000000004
product=00000000-0000-4000-a000-000000000005
measured=00000000-0000-4000-a000-000000000007
other_site=00000000-0000-4000-a000-000000000008
supplier=00000000-0000-4000-a000-000000000047
archived_supplier=00000000-0000-4000-a000-000000000048
manager=00000000-0000-4000-a000-000000000071
inspector=00000000-0000-4000-a000-000000000072
other_tenant=00000000-0000-4000-a000-000000000111
other_admin=00000000-0000-4000-a000-000000000113
url=http://127.0.0.1:8080/api/v1/purchase-orders
site_param="warehouseId=$site"

"${compose[@]}" up -d --wait db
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

start_api -f compose.purchase-orders-v48.yaml
[[ "$(sql -c 'SELECT version FROM public.flyway_schema_history ORDER BY installed_rank DESC LIMIT 1')" == 48 ]]
sql < ../../../../migrations/fixtures/postgres/seed-workspace.sql
sql <<SQL
UPDATE public.products SET low_stock_threshold = 20 WHERE id = '$product';
INSERT INTO public.warehouses (id, ecosystem_id, name, location) VALUES ('$other_site', '$tenant', 'Second', 'Annex');
INSERT INTO public.products
    (id, ecosystem_id, default_warehouse_id, name, sku, category, price, base_unit, quantity_precision, low_stock_threshold)
VALUES ('$measured', '$tenant', '$site', 'Café', 'MEASURED', 'General', 13.99, 'KG', 3, 6);
INSERT INTO public.stock_movements (ecosystem_id, product_id, user_id, type, qty, to_warehouse_id, provider)
VALUES ('$tenant', '$product', '$admin', 'IN', 100, '$other_site', 'Fixture supplier');
INSERT INTO public.suppliers (id, ecosystem_id, name, name_key, payment_terms, archived_at)
VALUES ('$supplier', '$tenant', 'Parts & Co', 'parts & co', 'Net 30', null),
       ('$archived_supplier', '$tenant', 'Archived supplier', 'archived supplier', null, now());
INSERT INTO public.product_supplier_references (ecosystem_id, supplier_id, part_number, product_id)
VALUES ('$tenant', '$supplier', '0012-AB', '$product'),
       ('$tenant', '$supplier', 'KG-01', '$measured'),
       ('$tenant', '$archived_supplier', 'HISTORY', '$product');
INSERT INTO public.ecosystems (id, name) VALUES ('$other_tenant', 'Separate purchasing fixture');
INSERT INTO auth.users (id, email) VALUES ('$other_admin', 'purchase-admin@fixture.invalid'),
       ('$inspector', 'purchase-inspector@fixture.invalid');
UPDATE public.profiles SET ecosystem_id = '$other_tenant' WHERE id = '$other_admin';
UPDATE public.profiles SET ecosystem_id = '$tenant' WHERE id = '$inspector';
INSERT INTO public.user_roles (user_id, role) VALUES ('$other_admin', 'admin'), ('$inspector', 'inspector');
INSERT INTO public.warehouse_assignments (ecosystem_id, user_id, warehouse_id)
VALUES ('$tenant', '$manager', '$site'), ('$tenant', '$inspector', '$site');
SQL

history=$(sql -c 'SELECT row_to_json(h) FROM public.flyway_schema_history h ORDER BY installed_rank')
movements=$(sql -c 'SELECT row_to_json(m) FROM public.stock_movements m ORDER BY id')
balances=$(sql -c 'SELECT row_to_json(b) FROM public.inventory_balances b ORDER BY ecosystem_id, product_id, warehouse_id')
start_api
[[ "$(sql -c 'SELECT version FROM public.flyway_schema_history ORDER BY installed_rank DESC LIMIT 1')" == 49 ]]
[[ "$history" == "$(sql -c "SELECT row_to_json(h) FROM public.flyway_schema_history h WHERE version <> '49' ORDER BY installed_rank")" ]]

token=$(fixture_token "$manager")
request 404 "$url/suggestions?warehouseId=$other_site"
request 200 "$url/suggestions?$site_param"
[[ "$body" == *'"partNumber":"0012-AB"'* && "$body" == *'"onHandQty":8,"outstandingQty":0,"suggestedQty":12'* ]]
[[ "$body" == *'"partNumber":"KG-01"'* && "$body" != *'Archived supplier'* && "$body" == *'"total":2'* ]]
request 200 "$url/suggestions?$site_param&size=1&page=1"
[[ "$body" == *'"page":1,"size":1,"total":2'* ]]
request 422 "$url/suggestions?$site_param&size=101"
request 200 "$url?$site_param"
[[ "$body" == *'"content":[]'* ]]

piece_line="{\"productId\":\"$product\",\"partNumber\":\"0012-AB\",\"quantity\":12}"
draft="{\"supplierId\":\"$supplier\",\"lines\":[$piece_line]}"
request 400 "$url?$site_param" --data "$draft"
request 422 "$url?$site_param" -H "Idempotency-Key: $(key 1)" --data "${draft/0012-AB/0012-ab}"
[[ "$body" == *'PURCHASE_ORDER_REFERENCE'* ]]
request 422 "$url?$site_param" -H "Idempotency-Key: $(key 1)" --data "${draft/:12/:12.125}"
[[ "$body" == *'INVALID_QUANTITY'* ]]
request 422 "$url?$site_param" -H "Idempotency-Key: $(key 1)" \
    --data "{\"supplierId\":\"$supplier\",\"lines\":[$piece_line,$piece_line]}"
[[ "$body" == *'PURCHASE_ORDER_DUPLICATE_PRODUCT'* ]]
request 201 "$url?$site_param" -H "Idempotency-Key: $(key 1)" --data "$draft"
piece_order=$(order_id)
[[ -n "$piece_order" && "$body" == *'"status":"DRAFT","version":0'* && "$body" == *'"receivedQty":0,"remainingQty":0'* ]]
created=$body
request 201 "$url?$site_param" -H "Idempotency-Key: $(key 1)" --data "$draft"
[[ "$body" == "$created" ]]
request 409 "$url?$site_param" -H "Idempotency-Key: $(key 1)" --data "${draft/:12/:15}"
request 200 "$url/suggestions?$site_param"
[[ "$body" == *'"onHandQty":8,"outstandingQty":0,"suggestedQty":12'* ]]

edit="{\"version\":0,\"lines\":[${piece_line/:12/:15}]}"
request 200 "$url/$piece_order?$site_param" -X PATCH -H "Idempotency-Key: $(key 2)" --data "$edit"
edited=$body
[[ "$body" == *'"status":"DRAFT","version":1'* && "$body" == *'"requestedQty":15,"orderedQty":0'* ]]
request 200 "$url/$piece_order?$site_param" -X PATCH -H "Idempotency-Key: $(key 2)" --data "$edit"
[[ "$body" == "$edited" ]]
request 422 "$url/$piece_order/status?$site_param" -H "Idempotency-Key: $(key 3)" --data '{"version":0,"status":"ORDERED"}'
[[ "$body" == *'PURCHASE_ORDER_STALE'* ]]

confirm='{"version":1,"status":"ORDERED"}'
(request 200 "$url/$piece_order/status?$site_param" -H "Idempotency-Key: $(key 3)" --data "$confirm"; printf '%s' "$body") > "$results/first" &
first=$!
(request 200 "$url/$piece_order/status?$site_param" -H "Idempotency-Key: $(key 3)" --data "$confirm"; printf '%s' "$body") > "$results/second" &
second=$!
wait "$first"
wait "$second"
cmp "$results/first" "$results/second"
request 200 "$url/$piece_order?$site_param"
[[ "$body" == *'"status":"ORDERED","version":2'* && "$body" == *'"orderedQty":15,"receivedQty":0,"remainingQty":15'* ]]
request 200 "$url/suggestions?$site_param"
[[ "$body" == *'"onHandQty":8,"outstandingQty":15,"suggestedQty":0'* ]]
request 422 "$url/$piece_order?$site_param" -X PATCH -H "Idempotency-Key: $(key 4)" --data "${edit/:0/:2}"
[[ "$body" == *'PURCHASE_ORDER_STATUS'* ]]

token=$(fixture_token "$inspector")
request 200 "$url/$piece_order?$site_param"
request 403 "$url/$piece_order/status?$site_param" -H "Idempotency-Key: $(key 3)" --data "$confirm"
token=$(fixture_token "$other_admin")
request 404 "$url/$piece_order?$site_param"
request 404 "$url/suggestions?$site_param"

token=$(fixture_token "$manager")
request 200 "$url/$piece_order/status?$site_param" -H "Idempotency-Key: $(key 5)" --data '{"version":2,"status":"CLOSED"}'
[[ "$body" == *'"status":"CLOSED","version":3'* && "$body" == *'"orderedQty":15,"receivedQty":0,"remainingQty":0'* ]]
request 200 "$url/suggestions?$site_param"
[[ "$body" == *'"onHandQty":8,"outstandingQty":0,"suggestedQty":12'* ]]
request 422 "$url/$piece_order/status?$site_param" -H "Idempotency-Key: $(key 6)" --data '{"version":3,"status":"ORDERED"}'

measured_draft="{\"supplierId\":\"$supplier\",\"lines\":[{\"productId\":\"$measured\",\"partNumber\":\"KG-01\",\"quantity\":3.125}]}"
request 201 "$url?$site_param" -H "Idempotency-Key: $(key 7)" --data "$measured_draft"
measured_order=$(order_id)
request 200 "$url/$measured_order/status?$site_param" -H "Idempotency-Key: $(key 8)" --data '{"version":0,"status":"ORDERED"}'
[[ "$body" == *'"baseUnit":"KG","quantityPrecision":3'* && "$body" == *'"remainingQty":3.125'* ]]
if sql -c "UPDATE public.products SET quantity_precision = 2 WHERE id = '$measured'"; then
    echo 'Open measured order allowed an incompatible precision change.' >&2
    exit 1
fi
request 200 "$url/$measured_order/status?$site_param" -H "Idempotency-Key: $(key 9)" --data '{"version":1,"status":"CANCELLED"}'
[[ "$body" == *'"status":"CANCELLED","version":2'* && "$body" == *'"orderedQty":3.125,"receivedQty":0,"remainingQty":0'* ]]
sql -c "UPDATE public.products SET quantity_precision = 2 WHERE id = '$measured'"

request 201 "$url?$site_param" -H "Idempotency-Key: $(key 10)" --data "$draft"
archival_order=$(order_id)
token=$(fixture_token "$admin")
request 200 "http://127.0.0.1:8080/api/v1/suppliers/$supplier/archive" -X POST
request 422 "$url/$archival_order/status?$site_param" -H "Idempotency-Key: $(key 11)" --data '{"version":0,"status":"ORDERED"}'
[[ "$body" == *'PURCHASE_ORDER_REFERENCE'* ]]
request 200 "$url/$piece_order?$site_param"
[[ "$body" == *'"supplierName":"Parts & Co"'* && "$body" == *'"status":"CLOSED"'* ]]
request 200 "$url/$archival_order/status?$site_param" -H "Idempotency-Key: $(key 12)" --data '{"version":0,"status":"CANCELLED"}'
[[ "$body" == *'"orderedAt":null'* && "$body" == *'"orderedQty":0'* ]]
request 200 "$url/suggestions?$site_param"
[[ "$body" == *'"total":0'* ]]

sql -c "DELETE FROM public.warehouse_assignments WHERE user_id = '$manager'"
token=$(fixture_token "$manager")
request 404 "$url/$piece_order/status?$site_param" -H "Idempotency-Key: $(key 3)" --data "$confirm"
request 404 "$url/$piece_order?$site_param"

[[ "$(sql -c "SELECT string_agg(status, ',' ORDER BY version) FROM public.purchase_order_status_events WHERE order_id = '$piece_order' AND actor_id = '$manager'")" == 'DRAFT,ORDERED,CLOSED' ]]
[[ "$(sql -c 'SELECT count(*) FROM public.purchase_orders')" == 3 ]]
[[ "$movements" == "$(sql -c 'SELECT row_to_json(m) FROM public.stock_movements m ORDER BY id')" ]]
[[ "$balances" == "$(sql -c 'SELECT row_to_json(b) FROM public.inventory_balances b ORDER BY ecosystem_id, product_id, warehouse_id')" ]]
echo 'Verified V48 to V49 upgrade, purchase order lifecycle, scoped suggestions, idempotence, concurrent confirmation and unchanged stock.'
