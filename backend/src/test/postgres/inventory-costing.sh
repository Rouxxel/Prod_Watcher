#!/usr/bin/env bash
# Run from backend/ after bootJar. Both modes use private disposable Compose projects.
set -Eeuo pipefail
trap 'printf "Inventory cost assertion failed at line %s\n" "$LINENO" >&2' ERR
cd "$(dirname "$0")"
[[ -f ../../../build/libs/app.jar ]]
[[ $# -eq 0 || ( $# -eq 1 && "$1" == --check-upgrade ) ]]
compose=(docker compose -p "prodwatch-costs-$$-$RANDOM" -f compose.yaml)
trap '"${compose[@]}" down -v >/dev/null' EXIT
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
    "${compose[@]}" exec -T api curl -sS -w '\n%{http_code}' -H "Authorization: Bearer $token" \
        -H 'Content-Type: application/json' -H 'X-Forwarded-For: 192.0.2.52' "$@"
}
request() {
    local expected=$1 response status
    shift
    response=$(invoke "$@")
    status=${response##*$'\n'}
    body=${response%$'\n'*}
    if [[ "$status" != "$expected" ]]; then
        printf 'Expected HTTP %s at %s, received %s (%s)\n' "$expected" "$1" "$status" "$body" >&2
        return 1
    fi
}
id() { printf '00000000-0000-4000-a052-%012d' "$1"; }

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
api=http://127.0.0.1:8080/api/v1
cost="$api/stock-movements/cost"
if [[ "${1:-}" == --check-upgrade ]]; then
    start_api -f compose.inventory-cost-v51.yaml
    [[ "$(sql -c 'select version from flyway_schema_history order by installed_rank desc limit 1')" == 51 ]]
    sql < ../../../../migrations/fixtures/postgres/seed-workspace.sql
    history=$(sql -c 'select row_to_json(h) from flyway_schema_history h order by installed_rank')
    legacy=$(sql -c "select to_jsonb(m) from stock_movements m order by id")
    start_api
    [[ "$history" == "$(sql -c "select row_to_json(h) from flyway_schema_history h where version <> '52' order by installed_rank")" ]]
    [[ "$legacy" == "$(sql -c 'select to_jsonb(m) from stock_movements m order by id')" ]]
    token=$(fixture_token 00000000-0000-4000-a000-000000000003)
    request 200 "$cost/stock"
    [[ "$body" == *'"locked":false'* && "$body" == *'"unknownQuantity":"8"'* && "$body" == *'"knownCost":[]'* ]]
else
    start_api
fi
[[ "$(sql -c 'select version from flyway_schema_history order by installed_rank desc limit 1')" == 52 ]]
[[ "$(sql -c "select not has_table_privilege('authenticated','inventory_cost_layers','select')
    and not has_table_privilege('authenticated','inventory_cost_inputs','insert')")" == t ]]

month=$(sql -c "select to_char(now() at time zone 'UTC','YYYY-MM')")
previous=$(sql -c "select to_char((now() at time zone 'UTC') - interval '1 month','YYYY-MM')")
post_receipt() {
    local key=$1 product=$2 part=$3 quantity=$4 amount=$5 currency=$6 source
    source=$(printf 'Part,Quantity,Unit,Reference\n%s,%s,piece,%s\n' "$part" "$quantity" "$key" | openssl base64 -A)
    request 201 "$api/supplier-receipts?warehouseId=$north" -H "Idempotency-Key: $(id "$key")" --data \
        "{\"supplierId\":\"$supplier\",\"documentKind\":\"INVOICE\",\"documentReference\":\"INV-$key\",
          \"sourceName\":\"fixture.csv\",\"sourceBytes\":\"$source\",
          \"lines\":[{\"productId\":\"$product\",\"partNumber\":\"$part\",\"quantity\":$quantity,
            \"unitCost\":\"$amount\",\"costCurrency\":\"$currency\"}]}"
    [[ "$body" == *"\"costCurrency\":\"$currency\""* ]]
}
sale_payload() {
    printf '{"items":[{"productId":"%s","name":"Fixture","sku":"%s","qty":%s,"unitPrice":20,"warehouseId":"%s"}],"subtotal":%s,"tax":0,"total":%s}' \
        "$1" "$2" "$3" "$4" "$((20*$3))" "$((20*$3))"
}
seed_cost_shop() {
    sql <<SQL
insert into ecosystems(id,name) values ('$tenant','Cost fixture');
insert into auth.users(id,email) values ('$admin','$admin@fixture.invalid'), ('$manager','$manager@fixture.invalid');
update profiles set ecosystem_id = '$tenant' where id in ('$admin','$manager');
insert into user_roles(user_id,role) values ('$admin','admin'), ('$manager','warehouse_manager');
insert into workspace_settings(id,ecosystem_id,business_name,business_time_zone,base_currency,tax_rate)
values ('$(id "$((offset+9))")','$tenant','Cost fixture','UTC','EUR',0);
insert into warehouses(id,ecosystem_id,name,location) values
    ('$north','$tenant','North','North'), ('$south','$tenant','South','South');
insert into warehouse_assignments values ('$tenant','$manager','$north');
insert into products(id,ecosystem_id,default_warehouse_id,name,sku,category,price,price_currency) values
    ('$product','$tenant','$north','Costed Fixture','COST','General',20,'EUR'),
    ('$mixed','$tenant','$north','Mixed Fixture','MIX','General',20,'EUR');
insert into suppliers(id,ecosystem_id,name,name_key) values ('$supplier','$tenant','Supply','supply');
insert into product_supplier_references(ecosystem_id,supplier_id,part_number,product_id) values
    ('$tenant','$supplier','A','$product'), ('$tenant','$supplier','B','$mixed');
SQL
}
for offset in 100 200; do
    tenant=$(id "$offset") admin=$(id "$((offset+1))") manager=$(id "$((offset+2))")
    north=$(id "$((offset+3))") south=$(id "$((offset+4))") product=$(id "$((offset+5))")
    mixed=$(id "$((offset+6))") supplier=$(id "$((offset+7))")
    seed_cost_shop
    token=$(fixture_token "$admin")
    request 200 "$cost/stock"
    [[ "$body" == *'"method":"WEIGHTED_AVERAGE","locked":false'* ]]
    method=WEIGHTED_AVERAGE expected_cogs=19 gross_margin=81
    if [[ "$offset" == 200 ]]; then
        request 200 "$cost/method" -X PATCH --data '{"method":"FIFO"}'
        [[ "$body" == *'"method":"FIFO","locked":false'* ]]
        method=FIFO expected_cogs=13 gross_margin=87
    fi

    post_receipt "$((offset+10))" "$product" A 4 2 EUR
    first=$body
    post_receipt "$((offset+10))" "$product" A 4 2 EUR
    [[ "$first" == "$body" ]]
    post_receipt "$((offset+11))" "$product" A 6 5 EUR
    request 200 "$cost/stock"
    [[ "$body" == *"\"method\":\"$method\",\"locked\":true"* && "$body" == *'"amount":"38"'* ]]
    other=FIFO
    if [[ "$method" == FIFO ]]; then other=WEIGHTED_AVERAGE; fi
    request 422 "$cost/method" -X PATCH --data "{\"method\":\"$other\"}"
    [[ "$body" == *'INVENTORY_COST_METHOD_LOCKED'* ]]

    request 201 "$api/transactions" --data "$(sale_payload "$product" COST 5 "$north")"
    transaction=$(sql -c "select id from transactions where ecosystem_id='$tenant' and items->0->>'sku'='COST'")
    request 200 "$cost/margin?businessMonth=$month&warehouseId=$north"
    [[ "$body" == *"\"coveredCogs\":\"$expected_cogs\""* && "$body" == *"\"coveredMargin\":\"$gross_margin\""* ]]
    post_receipt "$((offset+12))" "$product" A 2 8 EUR
    sql -c "update transactions set created_at = date_trunc('month', now() at time zone 'UTC') - interval '1 day'
        where id = '$transaction'"
    request 200 "$api/transactions/$transaction/refund" -X POST
    request 200 "$cost/margin?businessMonth=$month"
    [[ "$body" == *"\"coveredCogs\":\"-$expected_cogs\""* && "$body" == *"\"coveredMargin\":\"-$gross_margin\""* ]]
    request 200 "$cost/margin?businessMonth=$previous"
    [[ "$body" == *"\"coveredCogs\":\"$expected_cogs\""* && "$body" == *"\"coveredMargin\":\"$gross_margin\""* ]]
    request 200 "$cost/stock"
    [[ "$body" == *'"quantity":"12","unknownQuantity":"0","knownCost":[{"currency":"EUR","amount":"54"}]'* ]]

    # FIFO dispatch order loses the oldest quantity first. Weighted dispatch leaves the same
    # weighted unit value in transit as on dispatch. Receive in two postings with a loss between.
    request 201 "$api/shipments" -H "Idempotency-Key: $(id "$((offset+20))")" --data \
        "{\"productId\":\"$product\",\"fromWarehouseId\":\"$north\",\"toWarehouseId\":\"$south\",\"qty\":6}"
    shipment=$(sql -c "select id from shipments where ecosystem_id='$tenant'")
    request 201 "$api/shipments/$shipment/receipts" -H "Idempotency-Key: $(id "$((offset+21))")" --data '{"qty":2}'
    request 201 "$api/shipments/$shipment/losses" -H "Idempotency-Key: $(id "$((offset+22))")" --data '{"qty":1,"reason":"Lost"}'
    request 201 "$api/shipments/$shipment/receipts" -H "Idempotency-Key: $(id "$((offset+23))")" --data '{"qty":3,"reason":"Later"}'
    arrived=22.5
    if [[ "$method" == FIFO ]]; then arrived=28; fi
    request 200 "$cost/stock?warehouseId=$south"
    [[ "$body" == *"\"quantity\":\"5\",\"unknownQuantity\":\"0\",\"knownCost\":[{\"currency\":\"EUR\",\"amount\":\"$arrived\"}]"* ]]

    # Two concurrent withdrawals compete for all six remaining units in the North warehouse.
    withdrawal="{\"type\":\"OUT\",\"productId\":\"$product\",\"fromWarehouseId\":\"$north\",\"qty\":6,\"recipient\":\"Fixture customer\"}"
    codes=$(
        (response=$(invoke "$api/stock-movements" --data "$withdrawal"); printf '%s\n' "${response##*$'\n'}") & left=$!
        (response=$(invoke "$api/stock-movements" --data "$withdrawal"); printf '%s\n' "${response##*$'\n'}") & right=$!
        wait "$left" && wait "$right"
    )
    if [[ "$(sort <<<"$codes")" != $'201\n409' ]]; then
        printf 'Unexpected concurrent withdrawal statuses: %s\n' "$codes" >&2
        exit 1
    fi
    request 200 "$cost/stock?warehouseId=$north"
    [[ "$body" == *'"rows":[]'* ]]

    post_receipt "$((offset+13))" "$mixed" B 2 3 EUR
    post_receipt "$((offset+14))" "$mixed" B 2 5 USD
    request 201 "$api/stock-movements" --data \
        "{\"type\":\"IN\",\"productId\":\"$mixed\",\"toWarehouseId\":\"$north\",\"qty\":2,\"provider\":\"Unknown cost\"}"
    request 201 "$api/transactions" --data "$(sale_payload "$mixed" MIX 5 "$north")"
    request 200 "$cost/margin?businessMonth=$month&warehouseId=$north"
    [[ "$body" == *'"missingCostEvents":1,"currencyMismatchEvents":1'* && "$body" == *'"currency":"USD"'* ]]
    request 200 "$cost/stock?warehouseId=$north"
    [[ "$body" == *'"unknownRows":1'* && "$body" == *'"quantity":"1"'* ]]

    token=$(fixture_token "$manager")
    request 200 "$cost/stock"
    [[ "$body" == *"$north"* && "$body" != *"$south"* ]]
    request 404 "$cost/stock?warehouseId=$south"
    request 404 "$cost/margin?businessMonth=$month&warehouseId=$south"
    request 403 "$cost/method" -X PATCH --data '{"method":"FIFO"}'
done

[[ "$(sql -c "
    with layers as (
        select ecosystem_id, product_id, warehouse_id, sum(quantity) as quantity from inventory_cost_layers
        group by ecosystem_id, product_id, warehouse_id
    )
    select count(*) from inventory_balances b full join layers l using (ecosystem_id, product_id, warehouse_id)
    where coalesce(b.quantity,0) <> coalesce(l.quantity,0)")" == 0 ]]
history=$(sql -c 'select row_to_json(h) from flyway_schema_history h order by installed_rank')
start_api
[[ "$history" == "$(sql -c 'select row_to_json(h) from flyway_schema_history h order by installed_rank')" ]]
request 200 "$cost/stock?warehouseId=$north"
[[ "$body" == *'"unknownRows":1'* ]]
echo 'Inventory costing checks passed on the packaged API.'
