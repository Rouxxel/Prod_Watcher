#!/usr/bin/env bash
# Sourced by fresh-install.sh. All dates and sales are disposable fixture data.
check_settlement_reports() {
    local tenant=00000000-0000-4000-a000-000000000510
    local admin=00000000-0000-4000-a000-000000000511
    local manager=00000000-0000-4000-a000-000000000512
    local north=00000000-0000-4000-a000-000000000513
    local south=00000000-0000-4000-a000-000000000514
    local product=00000000-0000-4000-a000-000000000515
    local first=00000000-0000-4000-a000-000000000516
    local split=00000000-0000-4000-a000-000000000517
    local voided=00000000-0000-4000-a000-000000000518
    local settings=00000000-0000-4000-a000-000000000519
    local base=http://127.0.0.1:8080/api/v1/transactions
    local day1=2024-03-30 day2=2024-03-31
    local token response status body first_report second_report month_report snapshot correction_date reconciliation
    local first_line='{"productId":"'$product'","name":"Fixture","sku":"CLOSE-FIXTURE","qty":1,"unitPrice":10,"warehouseId":"'$north'","amounts":{"bookingPrecision":2,"gross":11.90,"tax":1.90}}'
    local second_line='{"warehouseId":"'$south'","amounts":{"bookingPrecision":2,"gross":10.70,"tax":0.70}}'
    local clf_line='{"warehouseId":"'$south'","amounts":{"bookingPrecision":4,"gross":1.0001,"tax":0.0001}}'

    sql <<SQL
BEGIN;
INSERT INTO ecosystems (id, name) VALUES ('$tenant', 'Settlement fixture');
INSERT INTO auth.users (id, email) VALUES ('$admin', 'settlement-admin@fixture.invalid'),
    ('$manager', 'settlement-manager@fixture.invalid');
UPDATE profiles SET ecosystem_id = '$tenant' WHERE id IN ('$admin', '$manager');
INSERT INTO user_roles (user_id, role) VALUES ('$admin', 'admin'), ('$manager', 'warehouse_manager');
INSERT INTO workspace_settings (id, ecosystem_id, business_name, business_time_zone)
VALUES ('$settings', '$tenant', 'Settlement fixture', 'Europe/Berlin');
INSERT INTO warehouses (id, ecosystem_id, name, location) VALUES
    ('$north', '$tenant', 'Original North', 'North'), ('$south', '$tenant', 'South', 'South');
INSERT INTO warehouse_assignments VALUES ('$tenant', '$manager', '$north');
INSERT INTO products (id, ecosystem_id, default_warehouse_id, name, sku, category, price)
VALUES ('$product', '$tenant', '$north', 'Fixture', 'CLOSE-FIXTURE', 'General', 10);
INSERT INTO transactions (id, ecosystem_id, cashier_id, currency, items, subtotal, tax, total, status, created_at)
VALUES ('$first', '$tenant', '$admin', 'EUR', '[$first_line]', 10, 1.90, 11.90, 'completed', '2024-03-30 22:59:59Z'),
       ('$split', '$tenant', '$admin', 'EUR', '[$first_line,$second_line]', 20, 2.60, 22.60, 'completed', '2024-03-30 23:00:00Z'),
       ('$voided', '$tenant', '$admin', 'CLF', '[$clf_line]', 1, 0.0001, 1.0001, 'void_', '2024-03-30 23:00:00Z');
INSERT INTO audit_entries (ecosystem_id, user_id, action, entity, entity_id, created_at)
VALUES ('$tenant', '$admin', 'TRANSACTION_VOIDED', 'transaction', '$voided', '2024-03-31 21:59:59Z');
COMMIT;
SQL

    settlement_request() {
        local expected=$1
        shift
        response=$("${compose[@]}" exec -T api curl -sS -w '\n%{http_code}' \
            -H "Authorization: Bearer $token" -H 'X-Forwarded-For: 192.0.2.51' "$@")
        status=${response##*$'\n'}
        body=${response%$'\n'*}
        if [[ "$status" != "$expected" ]]; then
            printf 'Settlement report fixture expected HTTP %s, received %s (%s)\n' "$expected" "$status" "$body" >&2
            return 1
        fi
    }

    token=$(fixture_token "$admin")
    settlement_request 200 "$base/settlement?businessDate=$day1"
    first_report=$body
    [[ "$first_report" == *'"endsBefore":"2024-03-30T23:00:00Z"'* ]]
    [[ "$first_report" == *'"currency":"EUR","sales":"11.90","refunds":"0","voids":"0","net":"11.90","taxCollected":"1.90"'* ]]
    [[ "$first_report" != *"$south"* ]]

    settlement_request 200 "$base/settlement?businessDate=$day2"
    second_report=$body
    [[ "$second_report" == *'"startsAt":"2024-03-30T23:00:00Z","endsBefore":"2024-03-31T22:00:00Z"'* ]]
    [[ "$second_report" == *'"currency":"CLF","sales":"1.0001","refunds":"0","voids":"1.0001","net":"0.0000","taxCollected":"0.0000"'* ]]
    settlement_request 200 "$base/settlement?businessDate=$day2&warehouseId=$south"
    [[ "$body" == *'"currency":"EUR","sales":"10.70","refunds":"0","voids":"0","net":"10.70","taxCollected":"0.70"'* ]]
    [[ "$body" != *"$north"* ]]

    settlement_request 200 "$base/settlement/monthly?businessMonth=2024-03"
    month_report=$body
    reconciliation=$(sql <<SQL
WITH monthly AS (SELECT \$fixture\$$month_report\$fixture\$::jsonb AS report),
     daily AS (SELECT \$fixture\$$first_report\$fixture\$::jsonb AS report UNION ALL
               SELECT \$fixture\$$second_report\$fixture\$::jsonb),
     daily_totals AS (
         SELECT row->'warehouseIds' AS sites, row->>'currency' AS currency,
                sum((row->>'sales')::numeric) AS sales, sum((row->>'refunds')::numeric) AS refunds,
                sum((row->>'voids')::numeric) AS voids, sum((row->>'net')::numeric) AS net,
                sum((row->>'taxCollected')::numeric) AS tax
         FROM daily CROSS JOIN jsonb_array_elements(report->'sales') row GROUP BY 1, 2
     ), monthly_totals AS (
         SELECT row->'warehouseIds' AS sites, row->>'currency' AS currency,
                (row->>'sales')::numeric AS sales, (row->>'refunds')::numeric AS refunds,
                (row->>'voids')::numeric AS voids, (row->>'net')::numeric AS net,
                (row->>'taxCollected')::numeric AS tax
         FROM monthly CROSS JOIN jsonb_array_elements(report->'rows') row
     )
SELECT (SELECT count(*) = 3 FROM monthly_totals)
    AND NOT EXISTS ((TABLE monthly_totals EXCEPT TABLE daily_totals)
                    UNION ALL (TABLE daily_totals EXCEPT TABLE monthly_totals))
    AND (SELECT jsonb_agg(jsonb_build_object('businessDate', report->'businessDate', 'rows', report->'sales')
                          ORDER BY report->>'businessDate') FROM daily) = (SELECT report->'days' FROM monthly);
SQL
    )
    [[ "$reconciliation" == t ]]
    settlement_request 200 "$base/settlement/monthly?businessMonth=2024-04"
    [[ "$body" == *'"rows":[],"days":[]'* ]]
    settlement_request 400 "$base/settlement/monthly?businessMonth=2024-13"

    token=$(fixture_token "$manager")
    settlement_request 200 "$base/settlement/monthly?businessMonth=2024-03"
    [[ "$body" == *"$north"* && "$body" != *"$south"* && "$body" != *'"currency":"CLF"'* ]]
    settlement_request 404 "$base/settlement?businessDate=$day2&warehouseId=$south"
    settlement_request 403 "$base/settlement/close?businessDate=$day1" -X POST
    settlement_request 403 "$base/settlement/close?businessDate=$day1"

    token=$(fixture_token "$admin")
    settlement_request 404 "$base/settlement/close?businessDate=$day1"
    settlement_request 422 "$base/settlement/close?businessDate=2999-01-01" -X POST
    [[ "$body" == *'"code":"SETTLEMENT_DAY_OPEN"'* ]]
    settlement_request 200 "$base/settlement/close?businessDate=$day1" -X POST
    snapshot=$body
    [[ "$snapshot" == *'Original North'* && "$snapshot" == *"$first_report"* ]]
    settlement_request 200 "$base/settlement/close?businessDate=$day2" -X POST &
    local first_close=$!
    settlement_request 200 "$base/settlement/close?businessDate=$day2" -X POST &
    local concurrent_close=$!
    wait "$first_close"
    wait "$concurrent_close"
    [[ "$(sql -c "select count(*) from settlement_closes where ecosystem_id='$tenant'")" == 2 ]]

    settlement_request 200 "$base/$first/refund" -X POST
    correction_date=$(sql -c "select (created_at AT TIME ZONE 'Europe/Berlin')::date from audit_entries
        where entity_id='$first' and action='TRANSACTION_REFUNDED'")
    settlement_request 200 "$base/settlement?businessDate=$correction_date"
    [[ "$body" == *'"currency":"EUR","sales":"0","refunds":"11.90","voids":"0","net":"-11.90","taxCollected":"-1.90"'* ]]
    sql -c "update warehouses set name='Renamed North' where id='$north';
        update workspace_settings set business_time_zone='UTC' where ecosystem_id='$tenant'"
    settlement_request 200 "$base/settlement/close?businessDate=$day1"
    [[ "$body" == "$snapshot" ]]
    settlement_request 200 "$base/settlement/close?businessDate=$day1" -X POST
    [[ "$body" == "$snapshot" ]]
    token=$(fixture_token 00000000-0000-4000-a000-000000000003)
    settlement_request 404 "$base/settlement/close?businessDate=$day1"

    sql <<SQL
DO \$\$
BEGIN
    IF has_table_privilege('authenticated', 'settlement_closes', 'SELECT')
       OR has_table_privilege('anon', 'settlement_closes', 'INSERT') THEN
        RAISE EXCEPTION 'Client role has a settlement close table grant';
    END IF;
    BEGIN
        UPDATE settlement_closes SET snapshot = '{}' WHERE ecosystem_id = '$tenant';
        RAISE EXCEPTION 'Settlement close allowed update';
    EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;
    END;
    BEGIN
        DELETE FROM settlement_closes WHERE ecosystem_id = '$tenant';
        RAISE EXCEPTION 'Settlement close allowed delete';
    EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;
    END;
END \$\$;
SQL
}
