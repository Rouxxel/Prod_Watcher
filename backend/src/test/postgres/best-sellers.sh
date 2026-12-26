#!/usr/bin/env bash
# Sourced by fresh-install.sh. Uses only synthetic sales, products and identities.
check_best_sellers() {
    local tenant=00000000-0000-4000-a000-000000000610
    local admin=00000000-0000-4000-a000-000000000611 manager=00000000-0000-4000-a000-000000000612
    local north=00000000-0000-4000-a000-000000000613 south=00000000-0000-4000-a000-000000000614
    local apple=00000000-0000-4000-a000-000000000615 bread=00000000-0000-4000-a000-000000000616
    local pear=00000000-0000-4000-a000-000000000617 plum=00000000-0000-4000-a000-000000000618
    local milk=00000000-0000-4000-a000-000000000619 missing=00000000-0000-4000-a000-000000000620
    local first=00000000-0000-4000-a000-000000000621 voided=00000000-0000-4000-a000-000000000622
    local settings=00000000-0000-4000-a000-000000000623
    local day=2024-03-31 next=2024-04-01 before=2024-03-30
    local base=http://127.0.0.1:8080/api/v1/transactions/settlement/best-sellers
    local token response status body

    sql <<SQL
BEGIN;
INSERT INTO ecosystems (id, name) VALUES ('$tenant', 'Ranking fixture');
INSERT INTO auth.users (id, email) VALUES ('$admin', 'ranking-admin@fixture.invalid'),
    ('$manager', 'ranking-manager@fixture.invalid');
UPDATE profiles SET ecosystem_id = '$tenant' WHERE id IN ('$admin', '$manager');
INSERT INTO user_roles (user_id, role) VALUES ('$admin', 'admin'), ('$manager', 'warehouse_manager');
INSERT INTO workspace_settings (id, ecosystem_id, business_name, business_time_zone)
VALUES ('$settings', '$tenant', 'Ranking fixture', 'Europe/Berlin');
INSERT INTO warehouses (id, ecosystem_id, name, location) VALUES
    ('$north', '$tenant', 'North', 'North'), ('$south', '$tenant', 'South', 'South');
INSERT INTO warehouse_assignments VALUES ('$tenant', '$manager', '$north');
INSERT INTO products (id, ecosystem_id, default_warehouse_id, name, sku, category, price, base_unit, quantity_precision)
VALUES ('$apple', '$tenant', '$north', 'Renamed Apple', 'NEW-APPLE', 'General', 999, 'PIECE', 0),
       ('$bread', '$tenant', '$north', 'Bread', 'BREAD', 'General', 8, 'PIECE', 0),
       ('$pear', '$tenant', '$south', 'Pear', 'PEAR', 'General', 10, 'PIECE', 0),
       ('$plum', '$tenant', '$south', 'Plum', 'PLUM', 'General', 4, 'KG', 3),
       ('$milk', '$tenant', '$north', 'Milk', 'MILK', 'General', 2, 'L', 3);
INSERT INTO transactions (id, ecosystem_id, cashier_id, currency, items, subtotal, tax, total, status, created_at)
VALUES ('$first', '$tenant', '$admin', 'EUR',
        '[{"productId":"$apple","name":"Hist. Apple","sku":"OLD-APPLE","qty":3,"unitPrice":10,"warehouseId":"$north","amounts":{"bookingPrecision":2,"net":30,"gross":33,"tax":3}}]',
        30, 3, 33, 'refunded', '2024-03-30 23:00:00Z'),
       (gen_random_uuid(), '$tenant', '$admin', 'EUR',
        '[{"productId":"$bread","name":"Bread","qty":4,"unitPrice":8,"warehouseId":"$north"}]',
        32, 6, 38, 'completed', '2024-03-30 23:01:00Z'),
       (gen_random_uuid(), '$tenant', '$admin', 'EUR',
        '[{"productId":"$apple","name":"Hist. Apple","sku":"OLD-APPLE","qty":3,"warehouseId":"$north","amounts":{"bookingPrecision":2,"net":30}},
          {"productId":"$pear","name":"Pear","qty":5,"warehouseId":"$south","amounts":{"bookingPrecision":2,"gross":55,"tax":5}}]',
        80, 8, 88, 'completed', '2024-03-31 21:59:59Z'),
       ('$voided', '$tenant', '$admin', 'CLF',
        '[{"productId":"$plum","name":"Plum","qty":1.250,"warehouseId":"$south","amounts":{"bookingPrecision":4,"net":5.4321}}]',
        5.4321, 0, 5.4321, 'void_', '2024-03-31 21:00:00Z'),
       (gen_random_uuid(), '$tenant', '$admin', 'USD',
        '[{"productId":"$milk","name":"Milk","qty":0.500,"unitPrice":2,"warehouseId":"$north"}]',
        1, 0, 1, 'completed', '2024-03-30 23:05:00Z'),
       (gen_random_uuid(), '$tenant', '$admin', NULL,
        '[{"productId":"$milk","name":"Milk","qty":0.125,"unitPrice":2,"warehouseId":"$north"}]',
        0.25, 0, 0.25, 'completed', '2024-03-30 23:06:00Z'),
       (gen_random_uuid(), '$tenant', '$admin', 'USD',
        '[{"productId":"$missing","name":"Deleted product","qty":2,"unitPrice":5,"warehouseId":"$south"}]',
        10, 0, 10, 'completed', '2024-03-30 23:07:00Z'),
       (gen_random_uuid(), '$tenant', '$admin', 'EUR',
        '[{"name":"Unidentified and unlocated","qty":1,"unitPrice":1}]',
        1, 0, 1, 'completed', '2024-03-30 23:08:00Z'),
       (gen_random_uuid(), '$tenant', '$admin', 'EUR',
        '[{"productId":"$bread","name":"Bread","qty":1,"unitPrice":8,"warehouseId":"$north"}]',
        99, 0, 99, 'completed', '2024-03-30 23:09:00Z'),
       (gen_random_uuid(), '$tenant', '$admin', 'EUR',
        '[{"productId":"$apple","name":"Undated Apple","qty":1,"unitPrice":10,"warehouseId":"$north"}]',
        10, 0, 10, 'void_', '2024-03-30 22:59:59Z');
INSERT INTO audit_entries (ecosystem_id, user_id, action, entity, entity_id, created_at)
VALUES ('$tenant', '$admin', 'TRANSACTION_REFUNDED', 'transaction', '$first', '2024-03-31 22:00:00Z'),
       ('$tenant', '$admin', 'TRANSACTION_VOIDED', 'transaction', '$voided', '2024-03-31 22:00:00Z');
COMMIT;
SQL

    ranking_request() {
        local expected=$1
        shift
        response=$("${compose[@]}" exec -T api curl -sS -w '\n%{http_code}' \
            -H "Authorization: Bearer $token" -H 'X-Forwarded-For: 192.0.2.61' "$@")
        status=${response##*$'\n'}
        body=${response%$'\n'*}
        if [[ "$status" != "$expected" ]]; then
            printf 'Best sellers fixture expected HTTP %s, received %s (%s)\n' "$expected" "$status" "$body" >&2
            return 1
        fi
    }

    # Compare exact group order and amounts, ignoring trailing zeros for these numeric assertions.
    expect_ranking() {
        local metric=$1 denomination=$2 expected=$3 actual
        actual=$(sql <<SQL
SELECT string_agg((row->>'name') || '=' || trim_scale((row->>'total')::numeric)::text, ',' ORDER BY position)
FROM jsonb_array_elements((\$ranking\$$body\$ranking\$::jsonb)->'$metric') ranking
CROSS JOIN LATERAL jsonb_array_elements(ranking->'rows') WITH ORDINALITY AS scores(row, position)
WHERE ranking->>'denomination' = '$denomination';
SQL
        )
        if [[ "$actual" != "$expected" ]]; then
            printf 'Best sellers %s %s expected [%s], received [%s]\n' "$metric" "$denomination" "$expected" "$actual" >&2
            return 1
        fi
    }

    token=$(fixture_token "$admin")
    ranking_request 200 "$base?from=$day&to=$day"
    [[ "$body" == *'"startsAt":"2024-03-30T23:00:00Z","endsBefore":"2024-03-31T22:00:00Z"'* ]]
    [[ "$body" == *'"unitsIncomplete":true,"netSalesIncomplete":true'* && "$body" == *'"sku":"OLD-APPLE"'* ]]
    [[ "$body" != *'Renamed Apple'* && "$body" != *'Unidentified and unlocated'* ]]
    expect_ranking byUnits PIECE 'Hist. Apple=6,Bread=5,Pear=5'
    expect_ranking byUnits KG 'Plum=1.25'
    expect_ranking byUnits L 'Milk=0.625'
    expect_ranking byNetSales EUR 'Hist. Apple=60,Pear=50,Bread=32'
    expect_ranking byNetSales CLF 'Plum=5.4321'
    expect_ranking byNetSales USD 'Deleted product=10,Milk=1'

    ranking_request 200 "$base?from=$day&to=$next&warehouseId=$north"
    expect_ranking byUnits PIECE 'Bread=5,Hist. Apple=3'
    expect_ranking byNetSales EUR 'Bread=32,Hist. Apple=30'
    [[ "$body" != *'Pear'* && "$body" != *'Plum'* ]]
    ranking_request 200 "$base?from=$next&to=$next"
    expect_ranking byUnits PIECE 'Hist. Apple=-3'
    expect_ranking byUnits KG 'Plum=-1.25'
    expect_ranking byNetSales EUR 'Hist. Apple=-30'
    expect_ranking byNetSales CLF 'Plum=-5.4321'
    ranking_request 200 "$base?from=$before&to=$before"
    [[ "$body" == *'"undatedCorrections":1'* ]]
    expect_ranking byNetSales EUR 'Undated Apple=10'
    ranking_request 400 "$base?from=$next&to=$day"
    ranking_request 400 "$base?from=$day"

    token=$(fixture_token "$manager")
    ranking_request 200 "$base?from=$day&to=$day"
    expect_ranking byUnits PIECE 'Bread=5,Hist. Apple=3'
    expect_ranking byNetSales EUR 'Bread=32,Hist. Apple=30'
    [[ "$body" != *'Pear'* && "$body" != *'Plum'* && "$body" != *'Deleted product'* ]]
    ranking_request 404 "$base?from=$day&to=$day&warehouseId=$south"
    token=$(fixture_token 00000000-0000-4000-a000-000000000003)
    ranking_request 404 "$base?from=$day&to=$day&warehouseId=$north"
    ranking_request 200 "$base?from=$day&to=$day"
    [[ "$body" == *'"byUnits":[],"byNetSales":[]'* ]]
    echo 'Best-seller unit and native currency groups, dated reversals, historical labels, legacy omissions and warehouse access passed.'
}
