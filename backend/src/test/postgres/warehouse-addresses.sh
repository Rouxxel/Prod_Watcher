#!/usr/bin/env bash
# Called from fresh-install.sh in the dedicated V43 upgrade mode.
check_warehouse_address_upgrade() {
    local workspace=00000000-0000-4000-a000-000000000001
    local admin=00000000-0000-4000-a000-000000000003
    local warehouse=00000000-0000-4000-a000-000000000004
    local manager=00000000-0000-4000-a000-000000000071
    local other=00000000-0000-4000-a000-000000000072
    local url=http://127.0.0.1:8080/api/v1/warehouses
    local token body history_v43 legacy assignments stock upgraded

    start_api -f compose.v43.yaml
    [[ "$(sql -c 'SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1')" == 43 ]]
    sql < ../../../../migrations/fixtures/postgres/seed-workspace.sql
    sql -c "INSERT INTO warehouses (id, ecosystem_id, name, location) VALUES ('$other', '$workspace', 'Other', 'Annex');
            INSERT INTO warehouse_assignments VALUES ('$workspace', '$manager', '$warehouse');"
    history_v43=$(history)
    legacy=$(sql -c 'SELECT to_jsonb(w) FROM warehouses w ORDER BY id')
    assignments=$(sql -c 'SELECT to_jsonb(a) FROM warehouse_assignments a')
    stock=$(sql -c 'SELECT to_jsonb(m) FROM stock_movements m ORDER BY id')

    start_api
    upgraded=$(history)
    [[ "$upgraded" == "$history_v43"$'\n'* && "$upgraded" == *'"version":"44"'* ]]
    [[ "$legacy" == "$(sql -c "SELECT to_jsonb(w) - ARRAY['country_code','region_code','street_address','address_status'] FROM warehouses w ORDER BY id")" ]]
    [[ "$assignments" == "$(sql -c 'SELECT to_jsonb(a) FROM warehouse_assignments a')" ]]
    [[ "$stock" == "$(sql -c 'SELECT to_jsonb(m) FROM stock_movements m ORDER BY id')" ]]
    echo 'V43 to V44 preserved legacy warehouse rows, assignments, stock movements and Flyway history.'

    warehouse_request() {
        local expected=$1 response
        shift
        response=$("${compose[@]}" exec -T api curl -sS -w '\n%{http_code}' \
            -H "Authorization: Bearer $token" -H 'Content-Type: application/json' "$@")
        body=${response%$'\n'*}
        [[ "${response##*$'\n'}" == "$expected" ]] || {
            printf 'Expected warehouse HTTP %s, obtained %s\n' "$expected" "${response##*$'\n'}" >&2
            return 1
        }
    }

    token=$(fixture_token "$manager")
    warehouse_request 200 "$url/$warehouse"
    [[ "$body" == *'"location":"Main"'* && "$body" == *'"address":null'* ]]
    warehouse_request 404 "$url/$other"
    warehouse_request 404 "$url/$other" -X PATCH --data \
        '{"address":{"countryCode":"DE","regionCode":"DE-BE","streetAddress":"Alexanderplatz 1"}}'
    warehouse_request 200 "$url/$warehouse" -X PATCH --data \
        '{"address":{"countryCode":"VE","regionCode":"VE-A","streetAddress":"Avenida Urdaneta 12"}}'
    [[ "$body" == *'"countryCode":"VE"'* && "$body" == *'"regionCode":"VE-A"'* ]]
    [[ "$(sql -c "SELECT location FROM warehouses WHERE id='$warehouse'")" == Main ]]
    warehouse_request 403 "$url" --data \
        '{"name":"Restricted","address":{"countryCode":"VA","streetAddress":"Via della Conciliazione"}}'

    token=$(fixture_token "$admin")
    warehouse_request 200 "$url/countries"
    [[ "$body" == *'"code":"DE-BE","labels":{"en":"Berlin","es":"Berlín"}'* ]]
    [[ "$body" == *'"code":"VE-A","labels":{"en":"Capital","es":"Distrito Capital"}'* ]]
    warehouse_request 422 "$url" --data \
        '{"name":"Bad country","address":{"countryCode":"ZZ","streetAddress":"Fixture Street"}}'
    [[ "$body" == *'"code":"INVALID_WAREHOUSE_ADDRESS"'* ]]
    warehouse_request 422 "$url/first" --data \
        '{"name":"Bad region","address":{"countryCode":"DE","regionCode":"VE-A","streetAddress":"Fixture Street"}}'
    warehouse_request 422 "$url" --data \
        '{"name":"Unknown region","address":{"countryCode":"DE","regionCode":"DE-ZZ","streetAddress":"Fixture Street"}}'
    warehouse_request 422 "$url/$warehouse" -X PATCH --data \
        '{"address":{"countryCode":"VE","streetAddress":"Fixture Street"}}'
    warehouse_request 422 "$url/$warehouse" -X PATCH --data \
        '{"location":"An older client cannot remove the structured address"}'
    warehouse_request 200 "$url/$warehouse"
    [[ "$body" == *'"streetAddress":"Avenida Urdaneta 12"'* ]]
    warehouse_request 201 "$url" --data \
        '{"name":"Berlin fixture","address":{"countryCode":"DE","regionCode":"DE-BE","streetAddress":"Alexanderplatz 1"}}'
    warehouse_request 201 "$url" --data \
        '{"name":"No region","address":{"countryCode":"VA","streetAddress":"Via della Conciliazione"}}'
    [[ "$body" == *'"regionCode":null'* ]]

    start_api
    warehouse_request 200 "$url/$warehouse"
    [[ "$body" == *'"id":"'"$warehouse"'"'* && "$body" == *'"regionCode":"VE-A"'* ]]
    warehouse_request 200 "$url"
    [[ "$body" == *'"regionCode":"DE-BE"'* && "$body" == *'"countryCode":"VA"'* ]]
    [[ "$assignments" == "$(sql -c 'SELECT to_jsonb(a) FROM warehouse_assignments a')" ]]
    [[ "$stock" == "$(sql -c 'SELECT to_jsonb(m) FROM stock_movements m ORDER BY id')" ]]
    echo 'Warehouse address API, bilingual labels, saved address reload and assignment boundaries passed.'
}
