#!/usr/bin/env bash
# Uses the admin and employee seeded before the migration in upgrade mode.
check_warehouse_assignments() {
    local admin=00000000-0000-4000-a000-000000000003
    local employee=00000000-0000-4000-a000-000000000071
    local first=00000000-0000-4000-a000-000000000004
    local second=00000000-0000-4000-a000-000000000072
    local base=http://127.0.0.1:8080/api/v1/users token response status body
    sql -c "insert into warehouses (id, ecosystem_id, name, location) values ('$second', '00000000-0000-4000-a000-000000000001','South','Annex')"
    token=$(fixture_token "$admin")
    fixture_request 200 "$base/$admin/warehouse-assignments"
    [[ "$body" == '{"workspaceWide":true,"warehouseIds":[]}' ]]
    fixture_request 200 "$base/$employee/warehouse-assignments"
    [[ "$body" == '{"workspaceWide":false,"warehouseIds":[]}' ]]
    fixture_request 200 "$base/$employee/warehouse-assignments" -X PATCH --data \
        "{\"expectedWarehouseIds\":[],\"warehouseIds\":[\"$first\",\"$second\"]}"
    [[ "$body" == *"$first"* && "$body" == *"$second"* ]]
    fixture_request 409 "$base/$employee/warehouse-assignments" -X PATCH --data \
        '{"expectedWarehouseIds":[],"warehouseIds":[]}'
    token=$(fixture_token "$employee")
    fixture_request 403 "$base/$employee/warehouse-assignments"
    local api=http://127.0.0.1:8080/api/v1
    local tenant=00000000-0000-4000-a000-000000000001
    local sku=00000000-0000-4000-a000-000000000081
    local transfer=00000000-0000-4000-a000-000000000082
    sql -c "insert into products (id,ecosystem_id,name,sku,category,price,default_warehouse_id)
            values ('$sku','$tenant','Shared coffee','00711','Grocery',2,'$first');
            insert into stock_movements (ecosystem_id,product_id,type,qty,to_warehouse_id,user_id,provider)
            values ('$tenant','$sku','IN',9,'$first','$admin','Fixture');
            insert into stock_movements (id,ecosystem_id,product_id,type,qty,from_warehouse_id,to_warehouse_id,user_id)
            values ('$transfer','$tenant','$sku','TRANSFER',3,'$first','$second','$admin');"
    fixture_request 200 "$api/stock-movements/$transfer"
    fixture_request 200 "$api/products/$sku"
    [[ "$body" == *'"stock":9'* && "$body" == *"$first"* && "$body" == *"$second"* ]]
    token=$(fixture_token "$admin")
    fixture_request 200 "$base/$employee/warehouse-assignments" -X PATCH --data \
        "{\"expectedWarehouseIds\":[\"$first\",\"$second\"],\"warehouseIds\":[\"$second\"]}"
    token=$(fixture_token "$employee")
    fixture_request 404 "$api/stock-movements/$transfer"
    fixture_request 404 "$api/warehouses/$first"
    fixture_request 200 "$api/products/$sku"
    [[ "$body" == *'"stock":3'* && "$body" != *"$first"* && "$body" == *"$second"* ]]
    fixture_request 404 "$api/products?warehouseId=$first"
    fixture_request 200 "$api/products?warehouseId=$second"
    [[ "$body" == *'"sku":"00711"'* ]]
    fixture_request 200 "$api/stock-counts"
    [[ "$body" == *'"total":0'* || "$body" == *'"totalElements":0'* ]]
    fixture_request 200 "$api/audit"
    [[ "$body" == '[]' ]]
    fixture_request 404 "$api/transactions/00000000-0000-4000-a000-000000000006"
    fixture_request 200 "$api/transactions"
    [[ "$body" == '[]' ]]
    sql <<SQL
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '$employee';
DO \$\$
BEGIN
    IF EXISTS (SELECT 1 FROM warehouses WHERE id='$first') OR
       EXISTS (SELECT 1 FROM stock_movements WHERE id='$transfer') OR
       EXISTS (SELECT 1 FROM transactions WHERE ecosystem_id='$tenant') OR
       EXISTS (SELECT 1 FROM audit_entries WHERE ecosystem_id='$tenant') OR
       (SELECT quantity FROM inventory_balances WHERE product_id='$sku' AND warehouse_id='$second') IS DISTINCT FROM 3::numeric OR
       EXISTS (SELECT 1 FROM inventory_balances WHERE product_id='$sku' AND warehouse_id='$first') THEN
        RAISE EXCEPTION 'Scoped data access mismatch';
    END IF;
END \$\$;
ROLLBACK;
SQL
    token=$(fixture_token "$admin")
    fixture_request 200 "$base/$employee/warehouse-assignments" -X PATCH --data \
        "{\"expectedWarehouseIds\":[\"$second\"],\"warehouseIds\":[]}"
    token=$(fixture_token "$employee")
    fixture_request 200 "$api/warehouses"
    [[ "$body" == '[]' ]]
    fixture_request 404 "$api/warehouses/$second"
    fixture_request 200 "$api/products/$sku"
    [[ "$body" == *'"stock":0'* && "$body" != *"$first"* && "$body" != *"$second"* ]]

}
