#!/usr/bin/env bash
# Runs inside the disposable migration fixture after the opening-import round trip.
check_physical_count() {
    local site=00000000-0000-4000-a000-000000000004
    local product=00000000-0000-4000-a000-000000000030
    local tenant=00000000-0000-4000-a000-000000000001
    local actor=00000000-0000-4000-a000-000000000003
    local token response status body count cutoff current submit left right i line
    local url=http://127.0.0.1:8080/api/v1/stock-counts
    token=$(fixture_token "$actor")
    sql -c "insert into products(id, ecosystem_id, default_warehouse_id, name, sku, category, price)
            values ('$product','$tenant','$site','Count fixture','COUNT-TEST','General',1)"
    [[ "$(sql -c "update workspace_settings set sales_enabled=false where ecosystem_id='$tenant' returning sales_enabled")" == f ]]
    local source preview
    source=$(printf '{"sheet":"sku\\twarehouseId\\tunit\\tquantity\\nCOUNT-TEST\\t%s\\tPIECE\\t46"}' "$site")
    fixture_request 200 "http://127.0.0.1:8080/api/v1/opening-imports/preview" --data "$source"
    preview=$(sed -nE 's/.*"previewId":"([0-9a-f]{64})".*/\1/p' <<<"$body")
    [[ -n "$preview" ]]
    fixture_request 200 "http://127.0.0.1:8080/api/v1/opening-imports/apply" --data "$(printf '{"importKey":"00000000-0000-4000-a000-000000000031","previewId":"%s","source":%s}' "$preview" "$source")"
    fixture_request 201 "http://127.0.0.1:8080/api/v1/stock-movements" --data "$(printf '{"type":"IN","productId":"%s","qty":2,"toWarehouseId":"%s","provider":"Fixture"}' "$product" "$site")"
    fixture_request 200 "$url" --data "$(printf '{"productId":"%s","warehouseId":"%s"}' "$product" "$site")"
    count=$(sql -c "select id from stock_counts where product_id='$product'")
    cutoff=$(sql -c "select baseline_cutoff from stock_counts where id='$count' and baseline_quantity=48")
    [[ -n "$cutoff" ]]
    submit=$(printf '{"countedQuantity":47,"reviewedCutoff":%s,"reason":"Damaged piece"}' "$cutoff")

    # Keep an actual receipt and issue uncommitted while the API attempts finalization.
    # The independent SKU lock must wait, then detect both movements even though their net change is zero.
    sql <<SQL &
SET application_name='physical-count-fixture';
BEGIN;
INSERT INTO stock_movements(ecosystem_id, product_id, user_id, type, qty, to_warehouse_id, provider)
VALUES ('$tenant','$product','$actor','IN',1,'$site','Count fixture');
INSERT INTO stock_movements(ecosystem_id, product_id, user_id, type, qty, from_warehouse_id, recipient)
VALUES ('$tenant','$product','$actor','OUT',1,'$site','Count fixture');
SELECT pg_sleep(4);
COMMIT;
SQL
    left=$!
    for ((i=0; i<40; i++)); do
        [[ "$(sql -c "select exists(select 1 from pg_stat_activity where application_name='physical-count-fixture' and wait_event='PgSleep')")" == t ]] && break
        sleep 0.05
    done
    [[ $i -lt 40 ]]
    fixture_request 409 "$url/$count/finalize" --data "$submit"
    wait "$left"
    grep -Fq '"code":"STALE_STOCK_COUNT"' <<<"$body"
    fixture_request 200 "$url/$count/movements"
    grep -Fq '"total":2' <<<"$body"
    fixture_request 200 "$url/$count"
    current=$(sed -nE 's/.*"review":\{[^}]*"cutoff":([0-9]+).*/\1/p' <<<"$body")
    [[ -n "$current" && $current -gt $cutoff ]]
    submit=$(printf '{"countedQuantity":47,"reviewedCutoff":%s,"reason":"Damaged piece"}' "$current")
    (fixture_request 200 "$url/$count/finalize" --data "$submit") & left=$!
    (fixture_request 200 "$url/$count/finalize" --data "$submit") & right=$!
    wait "$left"
    wait "$right"
    [[ "$(sql -c "select count(*) from stock_movements where product_id='$product' and type='ADJUSTMENT' and from_warehouse_id='$site' and qty=1 and note='Damaged piece'")" == 1 ]]
    [[ "$(sql -c "select quantity=47 from inventory_balances where warehouse_id='$site' and product_id='$product'")" == t ]]
    fixture_request 200 "$url/$count/movements"
    grep -Fq '"total":2' <<<"$body"
    fixture_request 200 "$url"
    grep -Fq '"reason":"Damaged piece"' <<<"$body"
    grep -Fq "\"finishedBy\":\"$actor\"" <<<"$body"
    # Stock inserts hold the product lock through commit. A review must wait for
    # the open receipt and include its quantity and ledger position.
    fixture_request 200 "$url" --data "$(printf '{"productId":"%s","warehouseId":"%s"}' "$product" "$site")"
    count=$(sql -c "select id from stock_counts where product_id='$product' and finished_at is null")
    coproc COUNT_RECEIPT { sql; }
    left=$COUNT_RECEIPT_PID
    printf '%s\n' "SET application_name='count-review-fixture';
        BEGIN;
        INSERT INTO stock_movements(ecosystem_id,product_id,user_id,type,qty,to_warehouse_id,provider)
        VALUES ('$tenant','$product','$actor','IN',2,'$site','Pending count receipt');
        SELECT 'ready';" >&"${COUNT_RECEIPT[1]}"
    read -r -t 30 line <&"${COUNT_RECEIPT[0]}"
    [[ "$line" == ready ]]
    [[ "$(sql -c "select quantity=47 from inventory_balances where product_id='$product' and warehouse_id='$site'")" == t ]]
    (
        fixture_request 200 "$url/$count"
        grep -Eq '"review":\{"quantity":49([.,}])' <<<"$body"
        current=$(sed -nE 's/.*"review":\{[^}]*"cutoff":([0-9]+).*/\1/p' <<<"$body")
        [[ -n "$current" && "$current" == "$(sql -c "select ledger_position from stock_movements
            where product_id='$product' and provider='Pending count receipt'")" ]]
    ) & right=$!
    for ((i=0; i<40; i++)); do
        [[ "$(sql -c "select exists(select 1 from pg_stat_activity waiter, pg_stat_activity receipt
            where receipt.application_name='count-review-fixture'
              and waiter.query like 'select id from products%for update'
              and receipt.pid = any(pg_blocking_pids(waiter.pid)))")" == t ]] && break
        sleep 0.05
    done
    printf 'COMMIT;\n\\q\n' >&"${COUNT_RECEIPT[1]}"
    wait "$left"
    [[ $i -lt 40 ]] || { echo 'Stock count review did not wait for its pending receipt' >&2; return 1; }
    wait "$right"
    token=$(fixture_token 00000000-0000-4000-a000-000000000024)
    fixture_request 404 "$url/$count"
}
