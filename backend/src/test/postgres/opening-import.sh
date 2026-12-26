#!/usr/bin/env bash
# Sourced after measured-stock.sh by the disposable PostgreSQL fixture.

assert_opening_progress() {
    local url=$1 key=$2 preview=$3 count=$4 expected_rows
    expected_rows=$(sql -c "SELECT string_agg(format('{\"rowNumber\":%s,\"movementId\":\"%s\"}', r.row_number, m.id),
                              ',' ORDER BY r.row_number)
                           FROM opening_import_rows r JOIN stock_movements m ON m.id=r.movement_id
                           WHERE r.import_key='$key' AND r.ecosystem_id=m.ecosystem_id AND m.note='Opening stock'")
    fixture_request 200 "$url/$key/progress"
    [[ "$body" == "{\"importKey\":\"$key\",\"previewId\":\"$preview\",\"status\":\"COMPLETED\",\"postedRows\":$count,\"rows\":[$expected_rows]}" ]]
}

check_opening_import() {
    local site=00000000-0000-4000-a000-000000000004
    local key=00000000-0000-4000-a000-000000000021
    local recovery_key=00000000-0000-4000-a000-000000000022
    local url=http://127.0.0.1:8080/api/v1/opening-imports
    local token response status body source preview request left right expected

    token=$(fixture_token 00000000-0000-4000-a000-000000000003)
    source=$(printf '{"sheet":"sku\\twarehouseId\\tunit\\tquantity\\nMEASURED-COFFEE\\t%s\\tKG\\t0.500\\n\\nMIGRATION-FIXTURE\\t%s\\tPIECE\\t2"}' "$site" "$site")
    fixture_request 200 "$url/preview" --data "$source"
    preview=$(sed -nE 's/.*"previewId":"([0-9a-f]{64})".*/\1/p' <<<"$body")
    [[ -n "$preview" ]]
    request=$(printf '{"importKey":"%s","previewId":"%s","source":%s}' "$key" "$preview" "$source")
    expected=$(printf '{"importKey":"%s","previewId":"%s","postedRows":2}' "$key" "$preview")
    (fixture_request 200 "$url/apply" --data "$request" && [[ "$body" == "$expected" ]]) &
    left=$!
    (fixture_request 200 "$url/apply" --data "$request" && [[ "$body" == "$expected" ]]) &
    right=$!
    wait "$left"
    wait "$right"
    fixture_request 200 "$url/$key"
    [[ "$body" == "$expected" ]]
    assert_opening_progress "$url" "$key" "$preview" 2
    local employee=00000000-0000-4000-a000-000000000071
    token=$(fixture_token "$employee")
    fixture_request 404 "$url/$key/progress"
    sql -c "INSERT INTO warehouse_assignments (ecosystem_id, user_id, warehouse_id)
            VALUES ('00000000-0000-4000-a000-000000000001','$employee','$site')"
    assert_opening_progress "$url" "$key" "$preview" 2
    sql -c "DELETE FROM warehouse_assignments WHERE user_id='$employee' AND warehouse_id='$site'"
    fixture_request 404 "$url/$key/progress"
    token=$(fixture_token 00000000-0000-4000-a000-000000000003)
    [[ "$(sql -c "SELECT quantity=0.750 FROM inventory_balances WHERE product_id='00000000-0000-4000-a000-000000000007'")" == t ]]
    fixture_request 409 "$url/apply" --data "${request/0.500/0.600}"
    grep -Fq '"code":"IMPORT_KEY_CONFLICT"' <<<"$body"
    fixture_request 409 "$url/apply" --data "${request/$key/$recovery_key}"
    grep -Fq '"code":"PREVIEW_ALREADY_APPLIED"' <<<"$body"

    source="${source/0.500/0.600}"
    fixture_request 200 "$url/preview" --data "$source"
    preview=$(sed -nE 's/.*"previewId":"([0-9a-f]{64})".*/\1/p' <<<"$body")
    request=$(printf '{"importKey":"%s","previewId":"%s","source":%s}' "$recovery_key" "$preview" "$source")
    # Pause after the final source row link while both movements are still uncommitted.
    sql <<SQL
CREATE FUNCTION fixture_pause_opening_import() RETURNS trigger LANGUAGE plpgsql AS \$\$
BEGIN
    PERFORM pg_sleep(90);
    RETURN NEW;
END;
\$\$;
CREATE TRIGGER fixture_pause_opening_import AFTER INSERT ON opening_import_rows
FOR EACH ROW WHEN (NEW.import_key = '$recovery_key' AND NEW.row_number = 4)
EXECUTE FUNCTION fixture_pause_opening_import();
SQL
    (fixture_request 500 "$url/apply" --max-time 100 --data "$request") &
    left=$!
    local pid deadline=$((SECONDS + 20)) progress
    while :; do
        pid=$(sql -c "SELECT pid FROM pg_stat_activity WHERE application_name='prodwatch-fixture'
                     AND wait_event='PgSleep' AND lower(query) LIKE '%insert into opening_import_rows%'")
        [[ -n "$pid" ]] && break
        if (( SECONDS >= deadline )); then
            echo 'Timed out waiting for opening confirmation to reach its final row link' >&2
            return 1
        fi
        sleep 0.2
    done
    fixture_request 404 "$url/$recovery_key/progress"
    [[ "$(sql -c "SELECT count(*) FROM stock_movements WHERE note='Opening stock'")" == 2 ]]
    [[ "$(sql -c "SELECT pg_terminate_backend($pid, 5000)")" == t ]]
    wait "$left"
    sql -c "DROP TRIGGER fixture_pause_opening_import ON opening_import_rows; DROP FUNCTION fixture_pause_opening_import()"

    start_api
    fixture_request 404 "$url/$recovery_key"
    fixture_request 404 "$url/$recovery_key/progress"
    [[ "$(sql -c "SELECT count(*) FROM opening_import_rows WHERE import_key='$recovery_key'")" == 0 ]]
    [[ "$(sql -c "SELECT quantity=0.750 FROM inventory_balances WHERE product_id='00000000-0000-4000-a000-000000000007'")" == t ]]
    [[ "$(sql -c "SELECT count(*) FROM audit_entries WHERE entity_id='$recovery_key'")" == 0 ]]
    fixture_request 200 "$url/apply" --data "$request"
    assert_opening_progress "$url" "$recovery_key" "$preview" 2
    progress=$body
    [[ "$progress" == *'"rowNumber":2'*'"rowNumber":4'* ]]

    # Recover the original receipt and movement IDs after loss of the successful response.
    start_api
    fixture_request 200 "$url/apply" --data "$request"
    fixture_request 200 "$url/$recovery_key/progress"
    [[ "$body" == "$progress" ]]
    [[ "$(sql -c "SELECT count(*) FROM stock_movements WHERE note='Opening stock'")" == 4 ]]
    [[ "$(sql -c "SELECT quantity=1.350 FROM inventory_balances WHERE product_id='00000000-0000-4000-a000-000000000007'")" == t ]]
    [[ "$(sql -c "SELECT count(*) FROM audit_entries WHERE entity_id='$recovery_key'")" == 1 ]]

    # Measure a single shop importing one opening balance for each of 200 distinct SKUs.
    sql <<'SQL'
INSERT INTO products (ecosystem_id,default_warehouse_id,name,sku,category,price)
SELECT '00000000-0000-4000-a000-000000000001','00000000-0000-4000-a000-000000000004',
       'Batch item ' || n, 'BATCH-' || n, 'General', 1 FROM generate_series(1,200) n;
SQL
    local batch_key=00000000-0000-4000-a000-000000000025
    local started reviewed finished i row_errors
    source='{"sheet":"sku\twarehouseId\tunit\tquantity'
    for ((i=1; i<=200; i++)); do source+="\nBATCH-$i\t$site\tPIECE\t1"; done
    source+='"}'
    started=$(date +%s%3N)
    fixture_request 200 "$url/preview" --data "$source"
    reviewed=$(date +%s%3N)
    preview=$(sed -nE 's/.*"previewId":"([0-9a-f]{64})".*/\1/p' <<<"$body")
    [[ -n "$preview" ]]
    request=$(printf '{"importKey":"%s","previewId":"%s","source":%s}' "$batch_key" "$preview" "$source")
    fixture_request 200 "$url/apply" --data "$request"
    finished=$(date +%s%3N)
    assert_opening_progress "$url" "$batch_key" "$preview" 200
    row_errors=$(sql -c "SELECT count(*) FROM generate_series(1,200) AS expected(n)
        WHERE NOT EXISTS (
            SELECT FROM opening_import_rows r JOIN stock_movements m ON m.id=r.movement_id
            JOIN products p ON p.id=m.product_id AND p.ecosystem_id=r.ecosystem_id
            JOIN inventory_balances b ON b.product_id=p.id AND b.warehouse_id=m.to_warehouse_id
            WHERE r.import_key='$batch_key' AND r.row_number=expected.n+1
              AND p.sku='BATCH-' || expected.n AND m.to_warehouse_id='$site'
              AND m.qty=1 AND b.quantity=1)")
    printf 'Synthetic opening batch (200 SKUs, one shop): preview %d ms, apply %d ms, %d/200 row errors\n' \
        "$((reviewed-started))" "$((finished-reviewed))" "$row_errors"
    [[ "$row_errors" == 0 ]]

    sql <<'SQL'
INSERT INTO ecosystems (id,name) VALUES ('00000000-0000-4000-a000-000000000023','Other fixture');
INSERT INTO auth.users (id,email) VALUES ('00000000-0000-4000-a000-000000000024','other@opening.fixture.invalid');
UPDATE profiles SET ecosystem_id='00000000-0000-4000-a000-000000000023' WHERE id='00000000-0000-4000-a000-000000000024';
INSERT INTO user_roles(user_id,role) VALUES ('00000000-0000-4000-a000-000000000024','warehouse_worker');
SQL
    token=$(fixture_token 00000000-0000-4000-a000-000000000024)
    fixture_request 404 "$url/$key"
    fixture_request 404 "$url/$key/progress"
    fixture_request 409 "$url/apply" --data "$request"
    grep -Fq '"code":"STALE_OPENING_PREVIEW"' <<<"$body"
}
