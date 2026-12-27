#!/usr/bin/env bash
# Run after ./gradlew bootJar. Uses a disposable PostgreSQL database and synthetic documents.
set -Eeuo pipefail
trap 'printf "Supplier receipt assertion failed at line %s\n" "$LINENO" >&2' ERR
cd "$(dirname "$0")"
[[ -f ../../../build/libs/app.jar ]] || { echo 'Build backend/build/libs/app.jar first' >&2; exit 1; }
compose=(docker compose -p "prodwatch-receipts-$$-$RANDOM" -f compose.yaml)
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
invoke() {
    "${compose[@]}" exec -T api curl -sS -w '\n%{http_code}' \
        -H "Authorization: Bearer $token" -H 'Content-Type: application/json' "$@"
}
request() {
    local expected=$1 response status
    shift
    response=$(invoke "$@")
    status=${response##*$'\n'}
    body=${response%$'\n'*}
    if [[ "$status" != "$expected" ]]; then
        printf 'Expected HTTP %s at %s, obtained %s with %s\n' "$expected" "$1" "$status" "$body" >&2
        return 1
    fi
}
key() { printf '00000000-0000-4000-a050-%012d' "$1"; }
source_bytes() { printf 'Part,Quantity,Unit,Reference\n0012-AB,%s,piece,%s\n' "$1" "$2"; }
encode_source() { source_bytes "$@" | openssl base64 -A; }
assert_balance() {
    [[ "$(sql -c "select quantity = $1 from inventory_balances where product_id = '$product' and warehouse_id = '$site'")" == t ]]
}

tenant=00000000-0000-4000-a000-000000000001
admin=00000000-0000-4000-a000-000000000003
site=00000000-0000-4000-a000-000000000004
product=00000000-0000-4000-a000-000000000005
other_site=00000000-0000-4000-a000-000000000008
supplier=00000000-0000-4000-a000-000000000047
manager=00000000-0000-4000-a000-000000000071
inspector=00000000-0000-4000-a000-000000000072
other_tenant=00000000-0000-4000-a000-000000000111
foreign_admin=00000000-0000-4000-a000-000000000113
foreign_site=00000000-0000-4000-a000-000000000114
api=http://127.0.0.1:8080/api/v1
receipts="$api/supplier-receipts"
orders="$api/purchase-orders"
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

start_api -f compose.supplier-receipts-v49.yaml
[[ "$(sql -c 'select version from flyway_schema_history order by installed_rank desc limit 1')" == 49 ]]
sql < ../../../../migrations/fixtures/postgres/seed-workspace.sql
sql <<SQL
INSERT INTO warehouses (id, ecosystem_id, name, location) VALUES ('$other_site', '$tenant', 'Annex', 'Annex');
INSERT INTO suppliers (id, ecosystem_id, name, name_key) VALUES ('$supplier', '$tenant', 'Parts & Co', 'parts & co');
INSERT INTO product_supplier_references (ecosystem_id, supplier_id, part_number, product_id)
VALUES ('$tenant', '$supplier', '0012-AB', '$product');
INSERT INTO ecosystems (id, name) VALUES ('$other_tenant', 'Second workspace');
INSERT INTO warehouses (id, ecosystem_id, name, location) VALUES ('$foreign_site', '$other_tenant', 'Other tenant', 'Main');
INSERT INTO auth.users (id, email) VALUES ('$foreign_admin', 'receipts-admin@fixture.invalid'),
    ('$inspector', 'receipts-inspector@fixture.invalid');
UPDATE profiles SET ecosystem_id = '$other_tenant' WHERE id = '$foreign_admin';
UPDATE profiles SET ecosystem_id = '$tenant' WHERE id = '$inspector';
INSERT INTO user_roles (user_id, role) VALUES ('$foreign_admin', 'admin'), ('$inspector', 'inspector');
INSERT INTO warehouse_assignments (ecosystem_id, user_id, warehouse_id)
VALUES ('$tenant', '$manager', '$site'), ('$tenant', '$inspector', '$site');
SQL

token=$(fixture_token "$manager")
line="{\"productId\":\"$product\",\"partNumber\":\"0012-AB\",\"quantity\":20}"
request 201 "$orders?$site_param" -H "Idempotency-Key: $(key 1)" --data "{\"supplierId\":\"$supplier\",\"lines\":[$line]}"
order=$(sed -nE 's/^\{"order":\{"id":"([^"]+)".*/\1/p' <<< "$body")
[[ -n "$order" ]]
request 200 "$orders/$order/status?$site_param" -H "Idempotency-Key: $(key 2)" --data '{"version":0,"status":"ORDERED"}'
order_line=$(sql -c "select id from purchase_order_lines where order_id = '$order'")
history=$(sql -c 'select row_to_json(h) from flyway_schema_history h order by installed_rank')
assert_balance 8

start_api
[[ "$(sql -c "select count(*) from flyway_schema_history where version = '54' and success")" == 1 ]]
[[ "$history" == "$(sql -c "select row_to_json(h) from flyway_schema_history h where installed_rank <= (select installed_rank from flyway_schema_history where version = '49') order by installed_rank")" ]]
[[ "$(sql -c "select not has_table_privilege('authenticated','supplier_receipts','select') and not has_table_privilege('anon','supplier_receipt_lines','select')")" == t ]]
request 200 "$api/suppliers/$supplier/receiving-preview/matches?$site_param&orderId=$order" \
    --data '{"partNumbers":["0012-AB"]}'
[[ "$body" == *"$product"* ]]
request 404 "$api/suppliers/$supplier/receiving-preview/matches?warehouseId=$other_site&orderId=$order" \
    --data '{"partNumbers":["0012-AB"]}'
request 200 "$receipts?$site_param"
[[ "$body" == *'"content":[]'* ]]
assert_balance 8

receipt_line="{\"productId\":\"$product\",\"partNumber\":\"0012-AB\",\"orderLineId\":\"$order_line\",\"quantity\":18,\"lotCode\":\"0007-A\",\"expiryDate\":\"2028-02-29\"}"
encoded=$(encode_source 20 'INV-20')
input="{\"supplierId\":\"$supplier\",\"orderId\":\"$order\",\"documentKind\":\"INVOICE\",\"documentReference\":\"INV-20\",\"documentDate\":\"2026-06-01\",\"sourceName\":\"fixture.csv\",\"sourceBytes\":\"$encoded\",\"lines\":[$receipt_line]}"

# Force a failure after the API has issued the stock movement and PO updates.
sql <<'SQL'
CREATE FUNCTION public.reject_fixture_receipt_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.action = 'SUPPLIER_RECEIPT_CONFIRMED' THEN
        RAISE EXCEPTION 'Synthetic receipt audit failure';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER reject_fixture_receipt_audit BEFORE INSERT ON audit_entries
    FOR EACH ROW EXECUTE FUNCTION public.reject_fixture_receipt_audit();
SQL
request 500 "$receipts?$site_param" -H "Idempotency-Key: $(key 3)" --data "$input"
assert_balance 8
[[ "$(sql -c 'select count(*) from stock_movements')" == 1 ]]
[[ "$(sql -c 'select count(*) from supplier_receipts')" == 0 ]]
[[ "$(sql -c 'select count(*) from supplier_receipt_lines')" == 0 ]]
[[ "$(sql -c "select received_qty = 0 from purchase_order_lines where id = '$order_line'")" == t ]]
[[ "$(sql -c "select version = 1 from purchase_orders where id = '$order'")" == t ]]
[[ "$(sql -c "select count(*) from operation_results where operation_key = '$(key 3)'")" == 0 ]]
sql -c 'DROP TRIGGER reject_fixture_receipt_audit ON audit_entries; DROP FUNCTION public.reject_fixture_receipt_audit()'

# Retry the rolled-back request; a second concurrent request with the same key replays it.
invoke "$receipts?$site_param" -H "Idempotency-Key: $(key 3)" --data "$input" > "$results/first" &
first=$!
invoke "$receipts?$site_param" -H "Idempotency-Key: $(key 3)" --data "$input" > "$results/second" &
second=$!
wait "$first"
wait "$second"
cmp "$results/first" "$results/second"
[[ "$(tail -n 1 "$results/first")" == 201 ]]
request 201 "$receipts?$site_param" -H "Idempotency-Key: $(key 3)" --data "$input"
[[ "$body" == "$(sed '$d' "$results/first")" && "$body" == *'"confirmedQty":18'* ]]
receipt=$(sql -c 'select id from supplier_receipts')
movement=$(sql -c "select movement_id from supplier_receipt_lines where receipt_id = '$receipt'")
[[ "$body" == *"$receipt"* && "$body" == *"$movement"* ]]
[[ "$body" == *'"lotCode":"0007-A"'* && "$body" == *'"expiryDate":"2028-02-29"'* ]]
request 409 "$receipts?$site_param" -H "Idempotency-Key: $(key 3)" --data "${input/0007-A/0007-B}"
request 422 "$receipts?$site_param" -H "Idempotency-Key: $(key 4)" --data "${input/fixture.csv/reupload.csv}"
[[ "$body" == *'SUPPLIER_RECEIPT_DUPLICATE_DOCUMENT'* ]]
revised=$(encode_source 20 'INV-20 revised file')
input_new_file=${input/$encoded/$revised}
request 422 "$receipts?$site_param" -H "Idempotency-Key: $(key 5)" --data "${input_new_file/INV-20/ inv-20 }"
[[ "$body" == *'SUPPLIER_RECEIPT_DUPLICATE_DOCUMENT'* ]]
request 200 "$orders/$order?$site_param"
[[ "$body" == *'"version":2'* && "$body" =~ \"orderedQty\":20(\.0+)?,\"receivedQty\":18(\.0+)?,\"remainingQty\":2(\.0+)? ]]
assert_balance 26
[[ "$(sql -c "select count(*) from stock_movements where id = '$movement' and type = 'IN' and qty = 18 and to_warehouse_id = '$site' and provider = 'Parts & Co' and user_id = '$manager'")" == 1 ]]
[[ "$(sql -c "select count(*) from audit_entries a join audit_warehouse_sites s on s.audit_id = a.id where a.entity_id = '$receipt' and a.action = 'SUPPLIER_RECEIPT_CONFIRMED' and a.user_id = '$manager' and s.warehouse_id = '$site' and a.details like '%INV-20%' and a.details like '%$movement%'")" == 1 ]]

request 200 "$receipts/$receipt?$site_param"
[[ "$body" == *"$order_line"* && "$body" == *"$manager"* && "$body" != *'sourceBytes'* ]]
[[ "$body" == *'"lotCode":"0007-A"'* && "$body" == *'"expiryDate":"2028-02-29"'* ]]
[[ "$(sql -c "select lot_code = '0007-A' and expiry_date = date '2028-02-29' from supplier_receipt_lines where movement_id = '$movement'")" == t ]]
request 200 "$receipts/$receipt/source?$site_param" -D -
[[ "$body" == *'Content-Disposition: attachment;'* && "$body" == *'Cache-Control: no-store'* && "$body" == *'X-Content-Type-Options: nosniff'* ]]
download=$("${compose[@]}" exec -T api curl -fsS -H "Authorization: Bearer $token" "$receipts/$receipt/source?$site_param" | openssl base64 -A)
[[ "$download" == "$encoded" ]]
request 404 "$receipts/$receipt/source?warehouseId=$other_site"
token=$(fixture_token "$inspector")
request 200 "$receipts/$receipt/source?$site_param"
request 403 "$receipts?$site_param" -H "Idempotency-Key: $(key 10)" --data "$input"
sql -c "delete from warehouse_assignments where user_id = '$inspector' and warehouse_id = '$site'"
request 404 "$receipts/$receipt/source?$site_param"
token=$(fixture_token "$foreign_admin")
request 404 "$receipts/$receipt/source?$site_param"
request 404 "$receipts/$receipt/source?warehouseId=$foreign_site"
token=$(fixture_token "$manager")

# Two first confirmations with different keys compete on the same direct upload.
request 200 "$receipts/matches?$site_param&supplierId=$supplier" --data '{"partNumbers":["0012-AB"]}'
[[ "$body" == *"$product"* && "$body" == *'"baseUnit":"PIECE"'* ]]
direct_bytes=$(encode_source 3 'DN-3')
direct="{\"supplierId\":\"$supplier\",\"documentKind\":\"DELIVERY\",\"documentReference\":\"DN-3\",\"sourceName\":\"direct.tsv\",\"sourceBytes\":\"$direct_bytes\",\"lines\":[${line/:20/:3}]}"
invoke "$receipts?$site_param" -H "Idempotency-Key: $(key 8)" --data "$direct" > "$results/first" &
first=$!
invoke "$receipts?$site_param" -H "Idempotency-Key: $(key 9)" --data "$direct" > "$results/second" &
second=$!
wait "$first"
wait "$second"
statuses=$(printf '%s\n' "$(tail -n 1 "$results/first")" "$(tail -n 1 "$results/second")" | sort)
[[ "$statuses" == $'201\n422' ]]
grep -q 'SUPPLIER_RECEIPT_DUPLICATE_DOCUMENT' "$results/first" "$results/second"
[[ "$(sql -c 'select count(*) from supplier_receipts')" == 2 ]]
[[ "$(sql -c 'select count(*) from stock_movements')" == 3 ]]
[[ "$(sql -c "select received_qty = 18 from purchase_order_lines where id = '$order_line'")" == t ]]
[[ "$(sql -c "select count(*) from supplier_receipt_lines where lot_code is null and expiry_date is null")" == 1 ]]
assert_balance 29
sql -c "delete from warehouse_assignments where user_id = '$manager' and warehouse_id = '$site'"
request 404 "$receipts?$site_param" -H "Idempotency-Key: $(key 3)" --data "$input"
request 404 "$receipts/$receipt/source?$site_param"
printf '%s\n' 'Supplier receipt checks passed: V49 upgrade, private source, partial PO, atomic rollback and retry, and concurrent direct upload.'
