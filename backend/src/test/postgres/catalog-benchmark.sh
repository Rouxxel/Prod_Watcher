#!/usr/bin/env bash
# Sourced by fresh-install.sh with a disposable migrated PostgreSQL database.
check_shipment_catalog_page() {
    local base=http://127.0.0.1:8080/api/v1/products/search
    local source=00000000-0000-4000-a000-000000000004
    local destination=00000000-0000-4000-a000-000000000072
    local token response status body
    token=$(fixture_token 00000000-0000-4000-a000-000000000071)
    fixture_request 404 "$base?warehouseId=$source"
    fixture_request 200 "$base?warehouseId=$destination&search=SHIP-TEST&size=1"
    [[ "$body" == *'"total":1'* && "$body" == *'"sku":"SHIP-TEST"'* && "$body" != *"$source"* ]]
    grep -Eq '"stock":18([.,}])' <<< "$body"
    fixture_request 200 "$base?warehouseId=$destination&search=SHIP-TEST&size=1&page=1"
    [[ "$body" == *'"content":[]'* && "$body" == *'"total":1'* ]]
}

check_catalog_benchmark() {
    sql <<'SQL'
INSERT INTO public.products (ecosystem_id, default_warehouse_id, name, sku, category, price)
SELECT '00000000-0000-4000-a000-000000000001', '00000000-0000-4000-a000-000000000004',
       'Benchmark item ' || (i % 100), 'BENCH-' || lpad(i::text, 5, '0'), 'Benchmark', 2
FROM generate_series(1, 2000) AS i;
INSERT INTO public.stock_movements (ecosystem_id, product_id, user_id, type, qty, to_warehouse_id, provider)
SELECT ecosystem_id, id, '00000000-0000-4000-a000-000000000003', 'IN', 5, default_warehouse_id, 'Fixture'
FROM public.products WHERE category = 'Benchmark' AND ecosystem_id = '00000000-0000-4000-a000-000000000001';
ANALYZE public.products;
ANALYZE public.stock_movements;
SQL
    # Accept only default-site or ledger membership in a warehouse-scoped query.
    local token response body status
    local base=http://127.0.0.1:8080/api/v1/products/search
    local first=00000000-0000-4000-a000-000000000004
    local second=00000000-0000-4000-a000-000000000072
    local employee=00000000-0000-4000-a000-000000000071
    token=$(fixture_token "$employee")
    fixture_request 404 "$base?warehouseId=$first"
    fixture_request 200 "$base?warehouseId=$second&category=Benchmark"
    [[ "$body" == *'"total":0'* ]]
    fixture_request 200 "$base?category=Benchmark&size=1"
    [[ "$body" == *'"total":2000'* && "$body" != *"$first"* ]]
    token=$(fixture_token 00000000-0000-4000-a000-000000000003)
    # Restart for an empty request-limit bucket. Time complete HTTP responses inside the API container.
    start_api
    "${compose[@]}" exec -T -e "BENCH_TOKEN=$token" api bash -se <<'BASH'
set -euo pipefail
base='http://127.0.0.1:8080/api/v1/products'
filter='category=Benchmark&search=Benchmark&warehouseId=00000000-0000-4000-a000-000000000004'
legacy="$base?$filter"
paged="$base/search?$filter&sort=NAME&page=0&size=50"
fetch() {
    curl -fsS -H "Authorization: Bearer $BENCH_TOKEN" "$@"
}
body=$(fetch "$paged")
[[ "$body" == *'"total":2000'* && $(grep -o '"sku":' <<< "$body" | wc -l) == 50 ]]
body=$(fetch "$legacy")
[[ $(grep -o '"sku":' <<< "$body" | wc -l) == 2000 ]]
for warmup in 1 2 3; do
    fetch -o /dev/null "$legacy"
    fetch -o /dev/null "$paged"
done
# Twenty samples per endpoint. Nearest-rank p95 is the 19th sorted observation.
benchmark() {
    seq 20 | xargs -P 4 -I '{}' curl -fsS -o /dev/null -w '%{time_total}\n' \
        -H "Authorization: Bearer $BENCH_TOKEN" "$1" | sort -n | sed -n '19p'
}
baseline=$(benchmark "$legacy")
paged_p95=$(benchmark "$paged")
echo "Catalog benchmark: 2000 products, 2000 receipts, 4 readers, 20 samples per route."
echo "Legacy array p95: ${baseline}s. First 50 rows p95: ${paged_p95}s."
BASH
}
