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
}
