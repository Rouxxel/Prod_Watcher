#!/usr/bin/env bash
# Sourced by fresh-install.sh. Uses only the disposable Compose project.

sku_fixture_request() {
    local expected=$1 response status
    shift
    response=$("${compose[@]}" exec -T api curl -sS -w '\n%{http_code}' \
        -H "Authorization: Bearer $token" -H 'Content-Type: application/json' "$@")
    status=${response##*$'\n'}
    if [[ "$status" != "$expected" ]]; then
        printf 'Expected HTTP %s, obtained %s for a product SKU scenario\n' "$expected" "$status" >&2
        return 1
    fi
    printf '%s\n' "${response%$'\n'*}"
}

check_product_sku() (
    local tenant=00000000-0000-4000-a000-000000000001
    local site=00000000-0000-4000-a000-000000000004
    local token url=http://127.0.0.1:8080/api/v1/products
    local fields first second first_sku second_sku first_id previous movements directory
    token=$(fixture_token 00000000-0000-4000-a000-000000000003)
    fields="\"category\":\"Cafés\",\"price\":1,\"warehouseId\":\"$site\",\"images\":[]"
    directory=$(mktemp -d)
    trap 'rm -f -- "$directory/first.json" "$directory/second.json"; rmdir -- "$directory"' EXIT
    previous=$(sql -c 'SELECT to_jsonb(t) FROM public.transactions t ORDER BY id')
    movements=$(sql -c 'SELECT to_jsonb(m) FROM public.stock_movements m ORDER BY id')

    sku_fixture_request 201 "$url" --data "{\"name\":\"Preclaimed\",\"sku\":\"CAFES-CREME\",$fields}" > /dev/null
    sku_fixture_request 201 "$url" --data "{\"name\":\"Crème\",$fields}" > "$directory/first.json" &
    first=$!
    sku_fixture_request 201 "$url" --data "{\"name\":\"Crème\",\"sku\":\"   \",$fields}" > "$directory/second.json" &
    second=$!
    wait "$first"
    wait "$second"
    first_sku=$(sed -n 's/.*"sku":"\([^"]*\)".*/\1/p' "$directory/first.json")
    second_sku=$(sed -n 's/.*"sku":"\([^"]*\)".*/\1/p' "$directory/second.json")
    [[ "$first_sku" != "$second_sku" ]]
    [[ "$first_sku" =~ ^CAFES-CREME-[23]$ && "$second_sku" =~ ^CAFES-CREME-[23]$ ]]
    first_id=$(sed -n 's/.*"id":"\([a-f0-9-]*\)".*/\1/p' "$directory/first.json")

    sku_fixture_request 422 "$url" --data "{\"name\":\"Explicit duplicate\",\"sku\":\"CAFES-CREME\",$fields}" |
        grep -Fq '"code":"SKU_ALREADY_EXISTS"'
    sku_fixture_request 400 "$url" --data "{\"name\":\"   \",$fields}" | grep -Fq '"code":"INVALID_PRODUCT_NAME"'
    sku_fixture_request 200 "$url/$first_id" -X PATCH --data '{"name":"Renamed","category":"Drinks"}' |
        grep -Fq "\"sku\":\"$first_sku\""
    sku_fixture_request 422 "$url/$first_id" -X PATCH --data "{\"sku\":\"$second_sku\"}" |
        grep -Fq '"code":"SKU_ALREADY_EXISTS"'
    sku_fixture_request 200 "$url/$first_id" -X PATCH --data '{"sku":"MY-CREME"}' |
        grep -Fq '"sku":"MY-CREME"'

    [[ "$(sql -c "SELECT count(*) FROM public.products WHERE ecosystem_id = '$tenant' AND sku IN ('CAFES-CREME', '$second_sku', 'MY-CREME')")" == 3 ]]
    [[ "$previous" == "$(sql -c 'SELECT to_jsonb(t) FROM public.transactions t ORDER BY id')" ]]
    [[ "$movements" == "$(sql -c 'SELECT to_jsonb(m) FROM public.stock_movements m ORDER BY id')" ]]
)
