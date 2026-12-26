#!/usr/bin/env bash
# Sourced after measured-stock.sh in the disposable PostgreSQL verification.
check_external_sales() {
    local workspace=00000000-0000-4000-a000-000000000421
    local admin=00000000-0000-4000-a000-000000000422
    local site=00000000-0000-4000-a000-000000000423
    local product=00000000-0000-4000-a000-000000000424
    local existing=00000000-0000-4000-a000-000000000006
    local base=http://127.0.0.1:8080/api/v1
    local endpoint="$base/transactions/external-sales"
    local issuance='2024-01-02T09:10:11.123456789Z'
    local admin_token other_token manager_token status body quote issued rate payload changed first id day correction second codes
    admin_token=$(fixture_token "$admin")
    other_token=$(fixture_token 00000000-0000-4000-a000-000000000003)
    manager_token=$(fixture_token 00000000-0000-4000-a000-000000000071)
    external_curl() {
        local token=$1
        shift
        "${compose[@]}" exec -T api curl -sS -H "Authorization: Bearer $token" \
            -H 'X-Forwarded-For: 192.0.2.42' -H 'Content-Type: application/json' "$@"
    }
    external_request() {
        local expected=$1 response
        shift
        response=$(external_curl "$@" -w '\n%{http_code}')
        status=${response##*$'\n'}
        body=${response%$'\n'*}
        if [[ "$status" != "$expected" ]]; then
            printf 'External sale fixture expected HTTP %s, received %s (%s)\n' "$expected" "$status" "$body" >&2
            return 1
        fi
    }

    sql <<SQL
INSERT INTO ecosystems (id, name) VALUES ('$workspace', 'External sale fixture');
INSERT INTO auth.users (id, email) VALUES ('$admin', 'external-sale@fixture.invalid');
UPDATE profiles SET ecosystem_id = '$workspace' WHERE id = '$admin';
INSERT INTO user_roles (user_id, role) VALUES ('$admin', 'admin');
INSERT INTO workspace_settings
    (id, ecosystem_id, business_name, base_currency, business_time_zone, tax_rate, accepted_tender_currencies)
VALUES ('00000000-0000-4000-a000-000000000425', '$workspace', 'External sale fixture', 'USD', 'UTC', 0.075, '["VES"]');
INSERT INTO warehouses (id, ecosystem_id, name, location) VALUES ('$site', '$workspace', 'Till fixture', 'Synthetic site');
INSERT INTO products (id, ecosystem_id, default_warehouse_id, name, sku, category, price)
VALUES ('$product', '$workspace', '$site', 'Till fixture item', 'EXTERNAL-TILL-FIXTURE', 'General', 10);
INSERT INTO stock_movements (ecosystem_id, product_id, user_id, type, qty, to_warehouse_id, provider)
VALUES ('$workspace', '$product', '$admin', 'IN', 2, '$site', 'Synthetic stock');
SQL
    issued=$(date -u +'%Y-%m-%dT%H:%M:%SZ')
    rate='{"fromCurrency":"USD","toCurrency":"VES","rate":50,"source":"Fixture till rate","asOf":"'"$issued"'"}'
    external_request 200 "$admin_token" "$base/settings" -X PATCH \
        --data "{\"tenderExchangePolicy\":{\"maxRateAgeSeconds\":3600,\"rates\":[$rate]}}"
    external_request 200 "$admin_token" "$base/transactions/quote" \
        --data "{\"items\":[{\"productId\":\"$product\",\"qty\":1,\"warehouseId\":\"$site\"}]}"
    quote=${body%\}}
    payload='{"provider":"Sample Till","externalReference":"Till-001 ","issuedAt":"'"$issuance"'","sale":'"$quote"','
    payload+='"tenders":[{"method":"CARD","currency":"USD","amount":4},{"method":"CASH","currency":"VES","amount":387.50,"exchangeRate":'"$rate"'}],'
    payload+='"changeCurrency":"VES"},"expectedChange":{"currency":"VES","amount":50}}'

    changed=${payload/\"tax\":0.75,\"total\"/\"tax\":0.751,\"total\"}
    [[ "$changed" != "$payload" ]]
    external_request 422 "$admin_token" "$endpoint" --data "$changed"
    [[ "$body" == *'"code":"EXTERNAL_SALE_AMOUNTS_MISMATCH"'* ]]
    external_request 422 "$admin_token" "$endpoint" --data "${payload/\"amount\":50/\"amount\":51}"
    [[ "$body" == *'"code":"EXTERNAL_SALE_AMOUNTS_MISMATCH"'* ]]
    [[ "$(sql -c "SELECT count(*) FROM external_sale_references WHERE ecosystem_id='$workspace'")" == 0 ]]
    [[ "$(sql -c "SELECT count(*) FROM transactions WHERE ecosystem_id='$workspace'")" == 0 ]]
    [[ "$(sql -c "SELECT count(*) FROM stock_movements WHERE product_id='$product'")" == 1 ]]

    codes=$(
        external_curl "$admin_token" "$endpoint" --data "$payload" -o /dev/null -w '%{http_code}\n' & left=$!
        external_curl "$admin_token" "$endpoint" --data "$payload" -o /dev/null -w '%{http_code}\n' & right=$!
        wait "$left" && wait "$right"
    )
    [[ "$codes" == $'200\n200' ]]
    external_request 200 "$admin_token" "$endpoint" --data "$payload"
    first=$body
    [[ "$first" == *'"externalReference":"Till-001 "'* && "$first" == *"\"issuedAt\":\"$issuance\""* ]]
    external_request 409 "$admin_token" "$endpoint" --data "${payload/$issuance/2024-01-03T09:10:11Z}"
    [[ "$body" == *'"code":"EXTERNAL_SALE_REFERENCE_CONFLICT"'* ]]
    read -r id day < <(sql -F ' ' -c "SELECT id, (created_at AT TIME ZONE 'UTC')::date FROM transactions
        WHERE ecosystem_id='$workspace' AND tax=0.75 AND subtotal=10 AND total=10.75")
    [[ "$first" == *"\"transactionId\":\"$id\""* ]]
    [[ "$(sql -c "SELECT count(*) FROM stock_movements WHERE product_id='$product' AND type='OUT'")" == 1 ]]
    external_request 200 "$admin_token" "$base/transactions/settlement?businessDate=$day"
    [[ "$body" == *'"currency":"USD","method":"CARD","received":"4.00","change":"0","corrections":"0","net":"4.00"'* ]]
    [[ "$body" == *'"currency":"VES","method":"CASH","received":"387.50","change":"50.00","corrections":"0","net":"337.50"'* ]]
    external_request 200 "$admin_token" "$base/transactions/settlement?businessDate=2024-01-02"
    [[ "$body" == *'"rows":[]'* ]]

    correction='{"provider":"Sample Till","externalReference":"Correction-001","originalExternalReference":"Till-001 ","type":"REFUND"}'
    external_request 404 "$other_token" "$endpoint/corrections" --data "$correction"
    external_request 404 "$admin_token" "$endpoint/corrections" --data "${correction/Till-001 /till-001 }"
    external_request 404 "$admin_token" "$endpoint/corrections" --data "${correction/Till-001 /Till-001}"
    external_request 403 "$manager_token" "$endpoint" --data "$payload"
    external_request 404 "$other_token" "$endpoint" \
        --data "{\"provider\":\"Sample Till\",\"externalReference\":\"Till-001 \",\"transactionId\":\"$id\"}"
    external_request 200 "$other_token" "$endpoint" \
        --data "{\"provider\":\"Sample Till\",\"externalReference\":\"Till-001 \",\"transactionId\":\"$existing\"}"
    [[ "$body" == *"\"transactionId\":\"$existing\""* ]]
    external_request 409 "$other_token" "$endpoint" \
        --data "{\"provider\":\"Different Till\",\"externalReference\":\"Legacy duplicate\",\"transactionId\":\"$existing\"}"
    [[ "$(sql -c "SELECT count(*) FROM external_sale_references WHERE external_reference='Till-001 '")" == 2 ]]
    [[ "$(sql -c "SELECT count(*) FROM transactions WHERE id='$existing' AND tax=1.58 AND status='completed'")" == 1 ]]

    codes=$(
        external_curl "$admin_token" "$endpoint/corrections" --data "$correction" -o /dev/null -w '%{http_code}\n' & left=$!
        external_curl "$admin_token" "$endpoint/corrections" --data "$correction" -o /dev/null -w '%{http_code}\n' & right=$!
        wait "$left" && wait "$right"
    )
    [[ "$codes" == $'200\n200' ]]
    external_request 200 "$admin_token" "$endpoint/corrections" --data "$correction"
    [[ "$body" == *"\"transactionId\":\"$id\""* && "$body" == *'"correctionType":"REFUND"'* ]]
    external_request 409 "$admin_token" "$endpoint/corrections" --data "${correction/REFUND/VOID}"
    external_request 409 "$admin_token" "$endpoint/corrections" --data "${correction/Correction-001/Correction-alias}"
    external_request 200 "$admin_token" "$endpoint" --data "$payload"
    [[ "$first" == "$body" ]]
    [[ "$(sql -c "SELECT count(*) FROM stock_movements WHERE product_id='$product' AND type='IN'")" == 2 ]]
    [[ "$(sql -c "SELECT count(*) FROM audit_entries WHERE entity_id='$id' AND action='TRANSACTION_REFUNDED'")" == 1 ]]
    day=$(sql -c "SELECT (created_at AT TIME ZONE 'UTC')::date FROM audit_entries
        WHERE entity_id='$id' AND action='TRANSACTION_REFUNDED'")
    external_request 200 "$admin_token" "$base/transactions/settlement?businessDate=$day"
    [[ "$body" == *'"method":"CARD"'*'"corrections":"-4.00"'* ]]
    [[ "$body" == *'"method":"CASH"'*'"corrections":"-337.50"'* ]]

    external_request 200 "$admin_token" "$endpoint" --data "${payload/Till-001 /Till-002}"
    second=$(sql -c "SELECT transaction_id FROM external_sale_references
        WHERE ecosystem_id='$workspace' AND external_reference='Till-002'")
    correction='{"provider":"Sample Till","externalReference":"Correction-002","originalExternalReference":"Till-002","type":"VOID"}'
    codes=$(
        external_curl "$admin_token" "$endpoint/corrections" --data "$correction" -o /dev/null -w '%{http_code}\n' & left=$!
        external_curl "$admin_token" "$base/transactions/$second/refund" -X POST -o /dev/null -w '%{http_code}\n' & right=$!
        wait "$left" && wait "$right"
    )
    [[ "$(sort <<<"$codes")" == $'200\n422' ]]
    [[ "$(sql -c "SELECT count(*) FROM audit_entries WHERE entity_id='$second'
        AND action IN ('TRANSACTION_REFUNDED','TRANSACTION_VOIDED')")" == 1 ]]
    [[ "$(sql -c "SELECT count(*) FROM stock_movements WHERE product_id='$product' AND type='IN'")" == 3 ]]
    [[ "$(sql -c "SELECT quantity=2 FROM inventory_balances WHERE product_id='$product' AND warehouse_id='$site'")" == t ]]
}
