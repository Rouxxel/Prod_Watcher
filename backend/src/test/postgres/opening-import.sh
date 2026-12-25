#!/usr/bin/env bash
# Sourced after measured-stock.sh by the disposable PostgreSQL fixture.

check_opening_import() {
    local site=00000000-0000-4000-a000-000000000004
    local key=00000000-0000-4000-a000-000000000021
    local recovery_key=00000000-0000-4000-a000-000000000022
    local url=http://127.0.0.1:8080/api/v1/opening-imports
    local token response status body source preview request left right expected

    token=$(fixture_token 00000000-0000-4000-a000-000000000003)
    source=$(printf '{"sheet":"sku\\twarehouseId\\tunit\\tquantity\\nMEASURED-COFFEE\\t%s\\tKG\\t0.500\\nMIGRATION-FIXTURE\\t%s\\tPIECE\\t2"}' "$site" "$site")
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
    [[ "$(sql -c "SELECT count(*) FROM opening_import_rows WHERE import_key='$key'")" == 2 ]]
    [[ "$(sql -c "SELECT quantity=0.750 FROM inventory_balances WHERE product_id='00000000-0000-4000-a000-000000000007'")" == t ]]
    fixture_request 409 "$url/apply" --data "${request/0.500/0.600}"
    grep -Fq '"code":"IMPORT_KEY_CONFLICT"' <<<"$body"
    fixture_request 409 "$url/apply" --data "${request/$key/$recovery_key}"
    grep -Fq '"code":"PREVIEW_ALREADY_APPLIED"' <<<"$body"

    source="${source/0.500/0.600}"
    fixture_request 200 "$url/preview" --data "$source"
    preview=$(sed -nE 's/.*"previewId":"([0-9a-f]{64})".*/\1/p' <<<"$body")
    request=$(printf '{"importKey":"%s","previewId":"%s","source":%s}' "$recovery_key" "$preview" "$source")
    # Force the second row link to fail after both adjustments were inserted.
    sql -c "ALTER TABLE opening_import_rows ADD CONSTRAINT fixture_row_failure CHECK (import_key <> '$recovery_key' OR row_number <> 3)"
    fixture_request 500 "$url/apply" --data "$request"
    fixture_request 404 "$url/$recovery_key"
    [[ "$(sql -c "SELECT count(*) FROM stock_movements WHERE note='Opening stock'")" == 2 ]]
    [[ "$(sql -c "SELECT count(*) FROM opening_import_rows WHERE import_key='$recovery_key'")" == 0 ]]
    sql -c "ALTER TABLE opening_import_rows DROP CONSTRAINT fixture_row_failure"
    fixture_request 200 "$url/apply" --data "$request"
    [[ "$(sql -c "SELECT count(*) FROM stock_movements WHERE note='Opening stock'")" == 4 ]]

    sql <<'SQL'
INSERT INTO ecosystems (id,name) VALUES ('00000000-0000-4000-a000-000000000023','Other fixture');
INSERT INTO auth.users (id,email) VALUES ('00000000-0000-4000-a000-000000000024','other@opening.fixture.invalid');
UPDATE profiles SET ecosystem_id='00000000-0000-4000-a000-000000000023' WHERE id='00000000-0000-4000-a000-000000000024';
INSERT INTO user_roles(user_id,role) VALUES ('00000000-0000-4000-a000-000000000024','warehouse_worker');
SQL
    token=$(fixture_token 00000000-0000-4000-a000-000000000024)
    fixture_request 404 "$url/$key"
    fixture_request 409 "$url/apply" --data "$request"
    grep -Fq '"code":"STALE_OPENING_PREVIEW"' <<<"$body"
}
