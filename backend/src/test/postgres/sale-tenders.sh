#!/usr/bin/env bash
# Sourced after measured-stock.sh for the HTTP assertion and fixture token helpers.
check_sale_tenders() {
    local workspace=00000000-0000-4000-a000-000000000001
    local admin=00000000-0000-4000-a000-000000000003
    local site=00000000-0000-4000-a000-000000000004
    local api=http://127.0.0.1:8080/api/v1
    local key=00000000-0000-4000-c000-000000000093
    local token response status body product quote request sale original observed rate corrected day
    token=$(fixture_token "$admin")
    sql <<'SQL'
INSERT INTO tax_categories (ecosystem_id, code)
VALUES ('00000000-0000-4000-a000-000000000001', 'tender-exempt');
INSERT INTO tax_rates (ecosystem_id, category_code, effective_from, rate, exempt)
VALUES ('00000000-0000-4000-a000-000000000001', 'tender-exempt', '2000-01-01', 0, true);
INSERT INTO products (ecosystem_id, default_warehouse_id, name, sku, category, price, price_currency, tax_category_code, price_convention)
SELECT ecosystem_id, id, 'Tender fixture', 'TENDER-FIXTURE', 'General', 10, 'USD', 'tender-exempt', 'GROSS'
FROM warehouses WHERE id = '00000000-0000-4000-a000-000000000004';
INSERT INTO stock_movements (ecosystem_id, product_id, user_id, type, qty, to_warehouse_id, provider)
SELECT ecosystem_id, id, '00000000-0000-4000-a000-000000000003', 'IN', 2, default_warehouse_id, 'Tender fixture'
FROM products WHERE sku = 'TENDER-FIXTURE';
SQL
    product=$(sql -c "SELECT id FROM products WHERE ecosystem_id='$workspace' AND sku='TENDER-FIXTURE'")
    observed=$(date -u +'%Y-%m-%dT%H:%M:%SZ')
    rate=$(printf '{"fromCurrency":"USD","toCurrency":"VES","rate":50,"source":"Synthetic reference","asOf":"%s"}' "$observed")
    corrected=$(printf '{"fromCurrency":"USD","toCurrency":"VES","rate":49,"source":"Synthetic reference","asOf":"%s"}' "$observed")

    fixture_request 200 "$api/settings" -X PATCH --data '{"baseCurrency":"USD","acceptedTenderCurrencies":["VES"]}'
    grep -Fq '"acceptedTenderCurrencies":["VES"]' <<<"$body"
    fixture_request 200 "$api/transactions/quote" --data "{\"items\":[{\"productId\":\"$product\",\"qty\":1,\"warehouseId\":\"$site\"}]}"
    quote=$(sed 's/}$//' <<<"$body")
    request="$quote,\"tenders\":[{\"method\":\"CARD\",\"currency\":\"USD\",\"amount\":4},{\"method\":\"CASH\",\"currency\":\"VES\",\"amount\":350,\"exchangeRate\":$rate}],\"changeCurrency\":\"VES\"}"
    fixture_request 422 "$api/transactions" -H "Idempotency-Key: $key" --data "$request"
    grep -Fq '"code":"TENDER_RATE_UNAVAILABLE"' <<<"$body"

    fixture_request 400 "$api/settings" -X PATCH --data "{\"tenderExchangePolicy\":{\"maxRateAgeSeconds\":3600,\"rates\":[$(sed 's/"rate":50/"rate":0/' <<<"$rate")]}}"
    grep -Fq '"code":"VALIDATION_FAILED"' <<<"$body"
    fixture_request 200 "$api/settings" -X PATCH --data "{\"tenderExchangePolicy\":{\"maxRateAgeSeconds\":3600,\"rates\":[$rate]}}"
    fixture_request 201 "$api/transactions" -H "Idempotency-Key: $key" --data "$request"
    original=$body
    sale=$(sql -c "SELECT id FROM transactions WHERE ecosystem_id='$workspace' AND items->0->>'sku'='TENDER-FIXTURE'
        AND total=10 AND (payment->'tenders'->0->>'amount')::numeric=4
        AND payment->'tenders'->1->>'currency'='VES' AND (payment->'tenders'->1->>'amount')::numeric=350
        AND (payment->'change'->>'amount')::numeric=50 AND payment->'change'->>'currency'='VES'
        AND payment->'change'->'exchangeRate'->>'fromCurrency'='USD'
        AND payment->'change'->'exchangeRate'->>'toCurrency'='VES'
        AND (payment->'change'->'exchangeRate'->>'rate')::numeric=50
        AND payment->'change'->'exchangeRate'->>'asOf'='$observed'")
    [[ -n "$sale" ]]
    fixture_request 200 "$api/settings" -X PATCH --data "{\"tenderExchangePolicy\":{\"maxRateAgeSeconds\":3600,\"rates\":[$corrected]}}"
    grep -Fq '"acceptedTenderCurrencies":["VES"]' <<<"$body"
    fixture_request 422 "$api/transactions" --data "$request"
    grep -Fq '"code":"TENDER_RATE_CHANGED"' <<<"$body"
    fixture_request 201 "$api/transactions" -H "Idempotency-Key: $key" --data "$request"
    [[ "$body" == "$original" ]]
    fixture_request 200 "$api/transactions/$sale"
    grep -Fq '"exchangeRate":{"fromCurrency":"USD","toCurrency":"VES","rate":"50",' <<<"$body"
    [[ "$(sql -c "SELECT quantity FROM inventory_balances WHERE product_id='$product' AND warehouse_id='$site'")" =~ ^1(\.0+)?$ ]]
    [[ "$(sql -c "SELECT count(*) FROM transactions WHERE ecosystem_id='$workspace' AND items->0->>'sku'='TENDER-FIXTURE'")" == 1 ]]

    day=$(sql -c "SELECT (t.created_at AT TIME ZONE coalesce(w.business_time_zone, 'UTC'))::date
        FROM transactions t JOIN workspace_settings w ON w.ecosystem_id = t.ecosystem_id WHERE t.id = '$sale'")
    fixture_request 200 "$api/transactions/settlement?businessDate=$day&warehouseId=$site"
    [[ "$(sql -v payload="$body" <<< "SELECT count(*) FROM jsonb_array_elements(:'payload'::jsonb->'rows') r
        WHERE r->>'currency'='VES' AND r->>'method'='CASH' AND (r->>'received')::numeric=350
            AND (r->>'change')::numeric=50 AND (r->>'net')::numeric=300")" == 1 ]]
    fixture_request 200 "$api/stock-movements/report?businessDay=$day&productId=$product&warehouseId=$site"
    [[ "$(sql -v payload="$body" <<< "SELECT (:'payload'::jsonb->'items'->0->>'closing')::numeric = 1")" == t ]]
}
