#!/usr/bin/env bash
# Executed in the isolated PostgreSQL fixture after role and site assignment tests.
check_posting() {
    local api=http://127.0.0.1:8080/api/v1
    local tenant=00000000-0000-4000-a000-000000000001 site=00000000-0000-4000-a000-000000000004
    local admin=00000000-0000-4000-a000-000000000003 employee=00000000-0000-4000-a000-000000000071
    local sku=00000000-0000-4000-a000-000000000090 receipt=00000000-0000-4000-a000-000000000091
    local checkout=00000000-0000-4000-a000-000000000092 rollback=00000000-0000-4000-a000-000000000093
    local token response status body input sale withdrawal first left right codes
    token=$(fixture_token "$admin")
    sql -c "insert into products (id,ecosystem_id,default_warehouse_id,name,sku,price,category)
            values ('$sku','$tenant','$site','Fixture','POST-TEST',1,'General');
            update workspace_settings set sales_enabled=true where ecosystem_id='$tenant'"
    input=$(printf '{"type":"IN","productId":"%s","qty":1,"toWarehouseId":"%s","provider":"Fixture supplier"}' "$sku" "$site")
    sale=$(fixture_sale "$sku" Fixture POST-TEST 1 1 1 0.08 1.08)
    withdrawal=$(printf '{"type":"OUT","productId":"%s","qty":1,"fromWarehouseId":"%s","recipient":"Fixture customer"}' "$sku" "$site")
    fixture_request 200 "$api/users/$employee/warehouse-assignments" -X PATCH --data \
        "{\"expectedWarehouseIds\":[],\"warehouseIds\":[\"$site\"]}"
    token=$(fixture_token "$employee")
    (fixture_request 201 "$api/stock-movements" -H "Idempotency-Key: $receipt" --data "$input") & left=$!
    (fixture_request 201 "$api/stock-movements" -H "Idempotency-Key: $receipt" --data "$input") & right=$!
    wait "$left"
    wait "$right"
    fixture_request 201 "$api/stock-movements" -H "Idempotency-Key: $receipt" --data "$input"
    [[ "$(sql -c "select count(*) from stock_movements where product_id='$sku'")" == 1 ]]
    fixture_request 409 "$api/stock-movements" -H "Idempotency-Key: $receipt" --data "${input/Fixture supplier/Changed}"
    [[ "$body" == *'"code":"OPERATION_KEY_CONFLICT"'* ]]
    token=$(fixture_token "$admin")
    fixture_request 200 "$api/users/$employee/warehouse-assignments" -X PATCH --data \
        "{\"expectedWarehouseIds\":[\"$site\"],\"warehouseIds\":[]}"
    token=$(fixture_token "$employee")
    fixture_request 404 "$api/stock-movements" -H "Idempotency-Key: $receipt" --data "$input"
    token=$(fixture_token "$admin")
    fixture_request 201 "$api/transactions" -H "Idempotency-Key: $checkout" --data "$sale"
    first=$body
    fixture_request 201 "$api/transactions" -H "Idempotency-Key: $checkout" --data "$sale"
    [[ "$first" == "$body" ]]
    fixture_request 409 "$api/transactions" -H "Idempotency-Key: $checkout" --data "${sale/Fixture/Changed}"
    [[ "$body" == *'"code":"OPERATION_KEY_CONFLICT"'* ]]

    # Fail the final result write after the inventory work, then recover with the same key.
    sql <<SQL
CREATE FUNCTION fixture_fail_posting_result() RETURNS trigger LANGUAGE plpgsql AS
\$\$ BEGIN RAISE EXCEPTION 'test result-write rollback'; END; \$\$;
CREATE TRIGGER fixture_fail_saved_result BEFORE UPDATE ON operation_results FOR EACH ROW
WHEN (NEW.operation_key = '$rollback') EXECUTE FUNCTION fixture_fail_posting_result();
SQL
    fixture_request 500 "$api/stock-movements" -H "Idempotency-Key: $rollback" --data "$input"
    [[ "$(sql -c "select count(*) from operation_results where operation_key='$rollback'")" == 0 ]]
    [[ "$(sql -c "select quantity=0 from inventory_balances where product_id='$sku'")" == t ]]
    sql -c 'drop trigger fixture_fail_saved_result on operation_results; drop function fixture_fail_posting_result()'
    fixture_request 201 "$api/stock-movements" -H "Idempotency-Key: $rollback" --data "$input"

    # Competing unkeyed withdrawal and checkout must agree on the last available unit.
    codes=$(
      "${compose[@]}" exec -T api curl -sS -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer $token" \
          -H 'Content-Type: application/json' --data "$withdrawal" "$api/stock-movements" & left=$!
      "${compose[@]}" exec -T api curl -sS -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer $token" \
          -H 'Content-Type: application/json' --data "$sale" "$api/transactions" & right=$!
      wait "$left" && wait "$right"
    )
    [[ "$(sort <<<"$codes")" == $'201\n409' ]]
    [[ "$(sql -c "select quantity=0 from inventory_balances where product_id='$sku'")" == t ]]
}
