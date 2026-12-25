#!/usr/bin/env bash
# Sourced after the shipment fixture. Use psql's quoted variable syntax to inspect exact decimals.
check_inventory_report() {
    local api=http://127.0.0.1:8080/api/v1/stock-movements/report
    local tenant=00000000-0000-4000-a000-000000000001 admin=00000000-0000-4000-a000-000000000003
    local worker=00000000-0000-4000-a000-000000000071 src=00000000-0000-4000-a000-000000000004
    local dst=00000000-0000-4000-a000-000000000072 sku=00000000-0000-4000-a000-000000000110
    local dispatch=00000000-0000-4000-a000-000000000111 receipt=00000000-0000-4000-a000-000000000112
    local token response status body cutoff pinned worker_cutoff line first_pid complete_count
    report_value() { sql -v payload="$body" <<< "select $1 from (select :'payload'::jsonb as r) data"; }
    report_expect() {
        [[ "$(report_value "$1")" == t ]] || { echo "Report assertion failed: $1" >&2; return 1; }
    }
    # Prior movement/count scenarios share the per-minute quota. Start this scenario with a fresh server.
    start_api
    token=$(fixture_token "$admin")
    sql <<SQL
UPDATE workspace_settings SET business_time_zone='Europe/Berlin' WHERE ecosystem_id='$tenant';
INSERT INTO products(id,ecosystem_id,default_warehouse_id,name,sku,category,price,base_unit,quantity_precision)
VALUES ('$sku','$tenant','$src','=Coffee, "special"','RPT-KG','General',1,'KG',3);
INSERT INTO stock_movements(ecosystem_id,product_id,user_id,type,qty,to_warehouse_id,provider,created_at)
VALUES ('$tenant','$sku','$admin','IN',11.375,'$src','Fixture','2024-03-30 22:59:59Z');
INSERT INTO stock_movements(ecosystem_id,product_id,user_id,type,qty,from_warehouse_id,to_warehouse_id,created_at)
VALUES ('$tenant','$sku','$admin','TRANSFER',1.125,'$src','$dst','2024-03-30 23:00:00Z');
INSERT INTO stock_movements(id,ecosystem_id,product_id,user_id,type,qty,from_warehouse_id,recipient,created_at)
VALUES ('$dispatch','$tenant','$sku','$admin','OUT',7.005,'$src','Fixture','2024-03-31 12:00:00Z');
INSERT INTO shipments VALUES ('$dispatch','$tenant','$dst');
INSERT INTO stock_movements(id,ecosystem_id,product_id,user_id,type,qty,to_warehouse_id,provider,created_at)
VALUES ('$receipt','$tenant','$sku','$admin','IN',3.125,'$dst','Fixture','2024-03-31 13:00:00Z');
INSERT INTO shipment_resolutions(id,shipment_id,kind,qty,actor_id,created_at,movement_id,reason)
VALUES (gen_random_uuid(),'$dispatch','RECEIPT',3.125,'$admin','2024-03-31 13:00:01Z','$receipt',null),
       (gen_random_uuid(),'$dispatch','LOSS',0.500,'$admin','2024-03-31 14:00:00Z',null,'Missing');
INSERT INTO stock_movements(ecosystem_id,product_id,user_id,type,qty,to_warehouse_id,provider,created_at)
VALUES ('$tenant','$sku','$admin','IN',9.875,'$dst','Fixture','2024-03-31 22:00:00Z');
SQL

    # Keep a backdated receipt in a real, open write transaction while the HTTP report captures its snapshot.
    coproc REPORT_WRITER { sql; }
    first_pid=$REPORT_WRITER_PID
    printf '%s\n' "BEGIN;
        INSERT INTO stock_movements(ecosystem_id,product_id,user_id,type,qty,to_warehouse_id,provider,created_at,report_xid)
        VALUES ('$tenant','$sku','$admin','IN',2.000,'$src','Fixture','2024-03-31 15:00:00Z',null);
        SELECT 'ready';" >&"${REPORT_WRITER[1]}"
    read -r -t 30 line <&"${REPORT_WRITER[0]}"
    [[ "$line" == ready ]]
    fixture_request 200 "$api?businessDay=2024-03-31&productId=$sku&size=1"
    report_expect "r->>'businessTimeZone'='Europe/Berlin' and (r->>'total')::int=2 and jsonb_array_length(r->'items')=1"
    report_expect "r->'totals'->0 @> '{\"baseUnit\":\"KG\",\"opening\":\"11.375\",\"movement\":\"-3.880\",\"closing\":\"7.495\",\"inTransit\":\"3.380\"}'"
    cutoff=$(report_value "r->>'cutoff'")
    pinned="cutoff=$cutoff&productId=$sku"
    printf 'COMMIT;\n\\q\n' >&"${REPORT_WRITER[1]}"
    wait "$first_pid"
    sql -c "update workspace_settings set business_time_zone='America/Caracas' where ecosystem_id='$tenant';
            insert into shipment_resolutions(id,shipment_id,kind,qty,reason,actor_id,created_at)
            values(gen_random_uuid(),'$dispatch','LOSS',1.000,'Late','$admin','2024-03-31 16:00:00Z')"
    fixture_request 200 "$api?$pinned&size=1&page=1"
    report_expect "r->'items'->0->>'warehouseId'='$dst' and r->'items'->0->>'closing'='4.250' and r->'items'->0->>'inTransit'='3.380'"
    report_expect "r->'totals'->0->>'closing'='7.495' and r->>'businessTimeZone'='Europe/Berlin'"
    fixture_request 200 "$api/movements?$pinned&warehouseId=$dst"
    report_expect "(r->>'total')::int=4 and (select sum((x->>'onHandDelta')::numeric)=4.250 and sum((x->>'inTransitDelta')::numeric)=3.380 from jsonb_array_elements(r->'items') x)"
    fixture_request 200 "$api/export.csv?$pinned"
    [[ "$body" == *"$src,"* && "$body" == *"$dst,"* && "$body" == *"\"'=Coffee, \"\"special\"\"\""* && "$body" == *',4.250,3.380'* ]]
    # A new report at the receipt's instant includes the on-hand and transit legs atomically.
    fixture_request 200 "$api?asOf=2024-03-31T13:00:00Z&productId=$sku"
    report_expect "r->'totals'->0->>'closing'='7.495' and r->'totals'->0->>'inTransit'='3.880'"
    sql -c "update workspace_settings set business_time_zone='Europe/Berlin' where ecosystem_id='$tenant'"
    fixture_request 200 "$api?businessDay=2024-03-31&productId=$sku"
    report_expect "r->'totals'->0->>'closing'='9.495' and r->'totals'->0->>'inTransit'='2.380'"
    fixture_request 200 "$api?size=1"
    report_expect "jsonb_array_length(r->'totals')>=2 and (select count(*)=count(distinct x->>'baseUnit') from jsonb_array_elements(r->'totals') x)"

    complete_count=$(report_value "(r->>'total')::int")
    [[ "$complete_count" -gt 100 ]]
    fixture_request 200 "$api/export.csv?cutoff=$(report_value "r->>'cutoff'")"
    [[ "$(printf '%s' "$body" | wc -l)" -eq "$((complete_count + 1))" ]]

    token=$(fixture_token "$worker")
    sql -c "delete from warehouse_assignments where user_id='$worker';
            insert into warehouse_assignments values ('$tenant','$worker','$dst')"
    fixture_request 404 "$api?$pinned"
    fixture_request 200 "$api?businessDay=2024-03-31&productId=$sku"
    report_expect "r->>'total'='1' and r->'items'->0->>'warehouseId'='$dst' and r->'totals'->0->>'closing'='4.250'"
    worker_cutoff=$(report_value "r->>'cutoff'")
    fixture_request 404 "$api/movements?cutoff=$worker_cutoff&warehouseId=$src"
    fixture_request 200 "$api/export.csv?cutoff=$worker_cutoff&productId=$sku"
    [[ "$body" == *"$dst"* && "$body" != *"$src"* ]]
    sql -c "delete from warehouse_assignments where user_id='$worker'"
    fixture_request 200 "$api/export.csv?cutoff=$worker_cutoff&productId=$sku"
    [[ "$body" != *"$dst"* && "$body" != *"$src"* ]]
    sql -c "insert into warehouse_assignments values ('$tenant','$worker','$dst')"
    sql -c "update user_roles set role='cashier' where user_id='$worker' and role='warehouse_manager'"
    fixture_request 403 "$api/export.csv?cutoff=$worker_cutoff"
    sql -c "update user_roles set role='warehouse_manager' where user_id='$worker' and role='cashier'"
    token=$(fixture_token 00000000-0000-4000-a000-000000000024)
    fixture_request 404 "$api/export.csv?$pinned"
    fixture_request 200 "$api?productId=$sku"
    report_expect "r->>'total'='0' and r->'totals'='[]'::jsonb"
    token=$(fixture_token "$admin")
    fixture_request 404 "$api?cutoff=$cutoff&warehouseId=00000000-0000-4000-a000-000000999999"
    fixture_request 422 "$api?cutoff=$cutoff&size=101"
    fixture_request 422 "$api?cutoff=$cutoff&businessDay=2024-03-31"
    sql -c "update inventory_report_cutoffs set expires_at=current_timestamp where id='$cutoff'"
    fixture_request 404 "$api?$pinned"
    fixture_request 200 "$api?size=1"
    [[ "$(sql -c "select count(*) from inventory_report_cutoffs where id='$cutoff'")" == 0 ]]
}
