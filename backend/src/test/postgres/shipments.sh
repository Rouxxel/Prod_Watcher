#!/usr/bin/env bash
# Runs after posting.sh against the disposable API and database.
check_shipments() {
    local api=http://127.0.0.1:8080/api/v1/shipments
    local tenant=00000000-0000-4000-a000-000000000001 admin=00000000-0000-4000-a000-000000000003
    local worker=00000000-0000-4000-a000-000000000071 src=00000000-0000-4000-a000-000000000004
    local dst=00000000-0000-4000-a000-000000000072 sku=00000000-0000-4000-a000-000000000100
    local token response status body dispatch shipment second first left right codes
    local keys=00000000-0000-4000-b000-0000000000
    token=$(fixture_token "$worker")
    sql -c "insert into products(id,ecosystem_id,default_warehouse_id,name,sku,category,price)
        values ('$sku','$tenant','$src','Shipment fixture','SHIP-TEST','General',1);
        insert into stock_movements(ecosystem_id,product_id,type,qty,to_warehouse_id,user_id,provider)
        values ('$tenant','$sku','IN',20,'$src','$admin','Fixture supplier')"
    dispatch=$(printf '{"productId":"%s","fromWarehouseId":"%s","toWarehouseId":"%s","qty":10}' "$sku" "$src" "$dst")
    fixture_request 404 "$api" -H "Idempotency-Key: ${keys}01" --data "$dispatch"
    sql -c "insert into warehouse_assignments values ('$tenant','$worker','$src')"
    fixture_request 200 "$api/destinations?fromWarehouseId=$src"
    [[ "$body" == *"{\"id\":\"$dst\",\"name\":\"South\"}"* && "$body" != *'"stock"'* && "$body" != *'"location"'* ]]
    fixture_request 404 "$api/destinations?fromWarehouseId=$dst"
    fixture_request 400 "$api" --data "$dispatch"
    fixture_request 201 "$api" -H "Idempotency-Key: ${keys}01" --data "$dispatch"
    first=$body
    shipment=$(sql -c "select s.id from shipments s join stock_movements m on m.id=s.id where m.product_id='$sku'")
    [[ "$body" == *"$shipment"* && "$body" == *'"inTransitQty":10'* && "$body" == *'"actorId":"'"$worker"'"'* ]]
    fixture_request 201 "$api" -H "Idempotency-Key: ${keys}01" --data "$dispatch"
    [[ "$body" == "$first" ]]
    fixture_request 404 "$api/$shipment/receipts" -H "Idempotency-Key: ${keys}02" --data '{"qty":8}'
    fixture_request 404 "$api/$shipment/losses" -H "Idempotency-Key: ${keys}03" --data '{"qty":2,"reason":"Missing"}'

    # Two distinct dispatches compete for the remaining ten. Only one may withdraw stock.
    shipment_status() {
        "${compose[@]}" exec -T api curl -sS -o /dev/null -w '%{http_code}\n' \
            -H "Authorization: Bearer $token" -H 'Content-Type: application/json' \
            -H "Idempotency-Key: $2" --data "$3" "$1"
    }
    codes=$(
        shipment_status "$api" "${keys}04" "$dispatch" & left=$!
        shipment_status "$api" "${keys}05" "$dispatch" & right=$!
        wait "$left" && wait "$right"
    )
    [[ "$(sort <<<"$codes")" == $'201\n409' ]]
    second=$(sql -c "select s.id from shipments s join stock_movements m on m.id=s.id
          where m.product_id='$sku' and s.id<>'$shipment'")
    [[ -n "$second" && "$(sql -c "select quantity=0 from inventory_balances where product_id='$sku' and warehouse_id='$src'")" == t ]]

    sql -c "delete from warehouse_assignments where user_id='$worker' and warehouse_id='$src'"
    fixture_request 404 "$api/$shipment"
    fixture_request 200 "$api"
    [[ "$body" == '[]' ]]
    fixture_request 404 "$api" -H "Idempotency-Key: ${keys}01" --data "$dispatch"
    sql -c "insert into warehouse_assignments values ('$tenant','$worker','$dst')"
    fixture_request 404 "$api?warehouseId=$src"
    fixture_request 200 "$api?warehouseId=$dst"
    [[ "$body" == *"$shipment"* && "$body" == *"$second"* ]]

    (fixture_request 201 "$api/$shipment/receipts" -H "Idempotency-Key: ${keys}02" --data '{"qty":8}') & left=$!
    (fixture_request 201 "$api/$shipment/receipts" -H "Idempotency-Key: ${keys}02" --data '{"qty":8}') & right=$!
    wait "$left"
    wait "$right"
    fixture_request 201 "$api/$shipment/receipts" -H "Idempotency-Key: ${keys}02" --data '{"qty":8}'
    first=$body
    [[ "$body" == *'"receivedQty":8'* && "$body" == *'"inTransitQty":2'* ]]
    [[ "$(sql -c "select quantity=8 from inventory_balances where product_id='$sku' and warehouse_id='$dst'")" == t ]]
    fixture_request 409 "$api/$second/receipts" -H "Idempotency-Key: ${keys}02" --data '{"qty":8}'
    fixture_request 422 "$api/$shipment/losses" -H "Idempotency-Key: ${keys}03" --data '{"qty":2,"reason":" "}'
    fixture_request 422 "$api/$shipment/receipts" -H "Idempotency-Key: ${keys}03" --data '{"qty":2}'
    fixture_request 422 "$api/$shipment/receipts" -H "Idempotency-Key: ${keys}03" --data '{"qty":3,"reason":"Late"}'

    codes=$(
        shipment_status "$api/$shipment/receipts" "${keys}06" '{"qty":2,"reason":"Late arrival"}' & left=$!
        shipment_status "$api/$shipment/receipts" "${keys}07" '{"qty":2,"reason":"Late arrival"}' & right=$!
        wait "$left" && wait "$right"
    )
    [[ "$(sort <<<"$codes")" == $'201\n422' ]]
    fixture_request 200 "$api/$shipment"
    [[ "$body" == *'"receivedQty":10'* && "$body" == *'"inTransitQty":0'* && "$body" == *'"reason":"Late arrival"'* ]]
    fixture_request 201 "$api/$shipment/receipts" -H "Idempotency-Key: ${keys}02" --data '{"qty":8}'
    [[ "$body" == "$first" ]]

    fixture_request 201 "$api/$second/receipts" -H "Idempotency-Key: ${keys}08" --data '{"qty":8}'
    fixture_request 201 "$api/$second/losses" -H "Idempotency-Key: ${keys}09" --data '{"qty":2,"reason":"Damaged in transit"}'
    [[ "$body" == *'"receivedQty":8'* && "$body" == *'"lostQty":2'* && "$body" == *'"inTransitQty":0'* ]]
    [[ "$body" == *'"type":"LOSS"'* && "$body" == *'"reason":"Damaged in transit"'* && "$body" == *'"movementId":null'* ]]
    [[ "$(sql -c "select quantity=18 from inventory_balances where product_id='$sku' and warehouse_id='$dst'")" == t ]]
    [[ "$(sql -c "select count(*) from shipment_resolutions where actor_id='$worker' and created_at is not null
            and shipment_id in ('$shipment','$second')")" == 4 ]]

    token=$(fixture_token 00000000-0000-4000-a000-000000000024)
    fixture_request 404 "$api/$shipment"
    fixture_request 404 "$api/$shipment/receipts" -H "Idempotency-Key: ${keys}10" --data '{"qty":1}'
}
