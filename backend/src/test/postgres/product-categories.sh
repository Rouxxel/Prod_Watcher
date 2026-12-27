#!/usr/bin/env bash
# Sourced by fresh-install.sh. Uses only the disposable Compose project.

check_product_categories() (
    local tenant=00000000-0000-4000-a000-000000000001
    local site=00000000-0000-4000-a000-000000000004
    local admin=00000000-0000-4000-a000-000000000003
    local employee=00000000-0000-4000-a000-000000000071
    local other_tenant=00000000-0000-4000-a000-000000000091
    local other_site=00000000-0000-4000-a000-000000000092
    local other_admin=00000000-0000-4000-a000-000000000093
    local product=00000000-0000-4000-a000-000000000094
    local url=http://127.0.0.1:8080/api/v1/products
    local fields token body status response directory first second
    fields="\"price\":1,\"warehouseId\":\"$site\",\"images\":[]"

    sql <<SQL
INSERT INTO public.ecosystems (id, name) VALUES ('$other_tenant', 'Other category fixture');
INSERT INTO auth.users (id, email) VALUES ('$other_admin', 'other-categories@fixture.invalid');
UPDATE public.profiles SET ecosystem_id = '$other_tenant' WHERE id = '$other_admin';
INSERT INTO public.user_roles (user_id, role) VALUES ('$other_admin', 'admin');
INSERT INTO public.warehouses (id, ecosystem_id, name, location)
VALUES ('$other_site', '$other_tenant', 'Other category site', 'Other city');
INSERT INTO public.products (ecosystem_id, default_warehouse_id, name, sku, category, price, created_at)
VALUES ('$tenant', '$site', 'ZZ Kitchen oldest', 'CATEGORY-LEGACY-1', 'Kitchen Storage', 1, '2020-01-01T00:00Z'),
       ('$tenant', '$site', 'ZZ Kitchen variant', 'CATEGORY-LEGACY-2', 'KITCHEN storage', 1, '2021-01-01T00:00Z'),
       ('$tenant', '$site', 'ZZ Kitchen whitespace', 'CATEGORY-LEGACY-3', E'  Kitchen\\t storage  ', 1, '2021-01-02T00:00Z'),
       ('$other_tenant', '$other_site', 'ZZ Other private', 'OTHER-CATEGORY', 'Other Private Category', 1, '2019-01-01T00:00Z'),
       ('$other_tenant', '$other_site', 'ZZ Other Kitchen', 'OTHER-KITCHEN', 'kitchen storage', 1, '2019-01-01T00:00Z');
INSERT INTO public.products (id, ecosystem_id, default_warehouse_id, name, sku, category, price)
VALUES ('$product', '$tenant', '$site', 'ZZ Editable', 'CATEGORY-MANUAL', 'General', 1);
INSERT INTO public.products (ecosystem_id, default_warehouse_id, name, sku, category, price)
SELECT '$tenant', '$site', 'AA Category fixture ' || n, 'CATEGORY-PAGING-' || n, 'General', 1
FROM generate_series(1, 55) n;
SQL

    token=$(fixture_token "$admin")
    fixture_request 200 "$url/search?page=0&size=50"
    [[ "$body" != *'"sku":"CATEGORY-LEGACY-1"'* ]]
    fixture_request 200 "$url/categories"
    [[ "$body" == *'"Kitchen Storage"'* && "$body" != *'KITCHEN storage'* && "$body" != *'Other Private Category'* ]]
    [[ "$(grep -o '"Kitchen Storage"' <<< "$body" | wc -l)" == 1 ]]

    fixture_request 200 "$url/search?category=%20kitchen%20%20storage%20&page=0&size=1"
    [[ "$body" == *'"sku":"CATEGORY-LEGACY-1"'* && "$body" == *'"total":3'* ]]
    fixture_request 200 "$url/search?category=Kitchen%20Storage&page=1&size=1"
    [[ "$body" == *'"sku":"CATEGORY-LEGACY-2"'* && "$body" == *'"total":3'* ]]
    fixture_request 200 "$url/search?category=Kitchen%20Storage&page=2&size=1"
    [[ "$body" == *'"sku":"CATEGORY-LEGACY-3"'* && "$body" == *'"total":3'* ]]
    fixture_request 200 "$url?category=Kitchen%20Storage"
    [[ "$body" == *'"sku":"CATEGORY-LEGACY-1"'* && "$body" == *'"sku":"CATEGORY-LEGACY-2"'* &&
       "$body" == *'"sku":"CATEGORY-LEGACY-3"'* ]]
    fixture_request 200 "$url?category=Kitchen%20Storage&search=variant"
    [[ "$body" == *'"sku":"CATEGORY-LEGACY-2"'* && "$body" != *'"sku":"CATEGORY-LEGACY-1"'* ]]

    fixture_request 201 "$url" --data "{\"name\":\"Tongs\",\"category\":\"  kitchen\\u00a0 STORAGE  \",$fields}"
    [[ "$body" == *'"category":"Kitchen Storage"'* && "$body" == *'"sku":"KITCHEN-STORAGE-TONGS"'* ]]
    fixture_request 200 "$url/$product" -X PATCH --data '{"category":"  kitchen  storage  "}'
    [[ "$body" == *'"category":"Kitchen Storage"'* && "$body" == *'"sku":"CATEGORY-MANUAL"'* ]]
    fixture_request 422 "$url/$product" -X PATCH --data '{"category":" \u00a0 "}'
    [[ "$body" == *'"code":"INVALID_PRODUCT_CATEGORY"'* ]]

    directory=$(mktemp -d)
    trap 'rm -f -- "$directory/create.json" "$directory/edit.json"; rmdir -- "$directory"' EXIT
    (fixture_request 201 "$url" --data "{\"name\":\"Basket\",\"category\":\"  Home  Storage \",$fields}"
        printf '%s\n' "$body") > "$directory/create.json" &
    first=$!
    (fixture_request 200 "$url/$product" -X PATCH --data '{"category":"home storage"}'
        printf '%s\n' "$body") > "$directory/edit.json" &
    second=$!
    wait "$first"
    wait "$second"
    [[ "$(sql -c "SELECT count(DISTINCT category) FROM public.products
        WHERE ecosystem_id = '$tenant' AND sku IN ('HOME-STORAGE-BASKET', 'CATEGORY-MANUAL')")" == 1 ]]
    [[ "$(sql -c "SELECT count(*) FROM public.products
        WHERE ecosystem_id = '$tenant' AND sku IN ('HOME-STORAGE-BASKET', 'CATEGORY-MANUAL')")" == 2 ]]
    grep -Fq '"sku":"CATEGORY-MANUAL"' "$directory/edit.json"
    fixture_request 200 "$url/categories"
    [[ "$(grep -oi '"home storage"' <<< "$body" | wc -l)" == 1 ]]

    token=$(fixture_token "$employee")
    fixture_request 200 "$url/categories"
    [[ "$body" == *'"Kitchen Storage"'* && "$body" != *'Other Private Category'* ]]
    token=$(fixture_token "$other_admin")
    fixture_request 200 "$url/categories"
    [[ "$body" == '["kitchen storage","Other Private Category"]' ]]
)
