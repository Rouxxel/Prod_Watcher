#!/usr/bin/env bash
# Sourced by fresh-install.sh. Uses only the disposable Compose project.

check_supplier_part_references() (
    local tenant=00000000-0000-4000-a000-000000000001
    local site=00000000-0000-4000-a000-000000000004
    local legacy=00000000-0000-4000-a000-000000000005
    local employee=00000000-0000-4000-a000-000000000114
    local other_tenant=00000000-0000-4000-a000-000000000111
    local other_site=00000000-0000-4000-a000-000000000112
    local other_admin=00000000-0000-4000-a000-000000000113
    local url=http://127.0.0.1:8080/api/v1/products
    local token body status response directory first second movements sales product supplier refs fields

    [[ "$(sql -c "SELECT count(*) FROM public.flyway_schema_history WHERE version = '47' AND success")" == 1 ]]
    [[ "$(sql -c 'SELECT count(*) FROM public.product_supplier_references')" == 0 ]]
    movements=$(sql -c 'SELECT to_jsonb(m) FROM public.stock_movements m ORDER BY id')
    sales=$(sql -c 'SELECT to_jsonb(t) FROM public.transactions t ORDER BY id')
    sql <<SQL
INSERT INTO public.ecosystems (id, name) VALUES ('$other_tenant', 'Other supplier fixture');
INSERT INTO auth.users (id, email) VALUES ('$other_admin', 'other-supplier@fixture.invalid');
UPDATE public.profiles SET ecosystem_id = '$other_tenant' WHERE id = '$other_admin';
INSERT INTO public.user_roles (user_id, role) VALUES ('$other_admin', 'admin');
INSERT INTO auth.users (id, email) VALUES ('$employee', 'supplier-worker@fixture.invalid');
UPDATE public.profiles SET ecosystem_id = '$tenant' WHERE id = '$employee';
INSERT INTO public.user_roles (user_id, role) VALUES ('$employee', 'warehouse_worker');
INSERT INTO public.warehouses (id, ecosystem_id, name, location)
VALUES ('$other_site', '$other_tenant', 'Supplier fixture site', 'Other city');
SQL
    token=$(fixture_token 00000000-0000-4000-a000-000000000003)
    fixture_request 200 "$url/$legacy"
    [[ "$body" == *'"supplierReferences":[]'* ]]
    fixture_request 200 "$url/$legacy" -X PATCH --data '{"name":"Legacy supplier fixture product"}'
    [[ "$body" == *'"supplierReferences":[]'* && "$body" == *'"sku":"MIGRATION-FIXTURE"'* ]]

    refs='[{"supplierName":"EMPI","partNumber":"0012-AB"},{"supplierName":"empi","partNumber":"0012-ab"}]'
    fields="\"category\":\"Supplier fixture\",\"warehouseId\":\"$site\",\"price\":10,\"images\":[],\"supplierReferences\":$refs"
    directory=$(mktemp -d)
    trap 'rm -f -- "$directory/first" "$directory/second"; rmdir -- "$directory"' EXIT
    submit_supplier_product() {
        "${compose[@]}" exec -T api curl -sS -w '\n%{http_code}\n' -H "Authorization: Bearer $token" \
            -H 'Content-Type: application/json' "$url" \
            --data "{\"name\":\"$1\",\"sku\":\"$1\",$fields}"
    }
    submit_supplier_product SUPPLIER-RACE-1 > "$directory/first" &
    first=$!
    submit_supplier_product SUPPLIER-RACE-2 > "$directory/second" &
    second=$!
    wait "$first"
    wait "$second"
    [[ "$(tail -q -n 1 "$directory/first" "$directory/second" | sort | paste -sd,)" == 201,422 ]]
    grep -Fq 'Supplier part number already belongs to another product' "$directory/first" "$directory/second"
    product=$(sql -c "SELECT id FROM public.products WHERE sku IN ('SUPPLIER-RACE-1','SUPPLIER-RACE-2')")
    supplier=$(sql -c "SELECT id FROM public.suppliers WHERE ecosystem_id = '$tenant' AND name = 'EMPI'")
    [[ -n "$product" && -n "$supplier" ]]
    [[ "$(sql -c "SELECT count(*) FROM public.product_supplier_references WHERE product_id = '$product' AND supplier_id = '$supplier'")" == 2 ]]
    fixture_request 200 "$url/$product" -X PATCH --data "{\"supplierReferences\":$refs}"
    fixture_request 200 "$url/$product" -X PATCH --data '{"price":24}'
    [[ "$body" == *'"partNumber":"0012-AB"'* && "$body" == *'"partNumber":"0012-ab"'* ]]
    [[ "$(sql -c "SELECT product_id FROM public.product_supplier_references
                  WHERE ecosystem_id = '$tenant' AND supplier_id = '$supplier' AND part_number = '0012-AB'")" == "$product" ]]
    [[ "$(sql -c "SELECT count(*) FROM public.product_supplier_references
                  WHERE ecosystem_id = '$tenant' AND supplier_id = '$supplier' AND part_number IN ('012-AB', '0012-AB ')")" == 0 ]]

    fixture_request 201 "$url" --data "{\"name\":\"Other supplier part\",\"sku\":\"OTHER-SUPPLIER-PART\",
        \"category\":\"Supplier fixture\",\"warehouseId\":\"$site\",\"price\":10,\"images\":[],
        \"supplierReferences\":[{\"supplierName\":\"Other Supplier\",\"partNumber\":\"0012-AB\"}]}"
    token=$(fixture_token "$other_admin")
    fixture_request 404 "$url/$product"
    fixture_request 201 "$url" --data "{\"name\":\"Foreign supplier part\",\"sku\":\"FOREIGN-SUPPLIER-PART\",
        \"category\":\"Supplier fixture\",\"warehouseId\":\"$other_site\",\"price\":10,\"images\":[],
        \"supplierReferences\":[{\"supplierName\":\"EMPI\",\"partNumber\":\"0012-AB\"}]}"
    [[ "$body" != *"\"supplierId\":\"$supplier\""* ]]
    fixture_request 200 "$url/search?search=0012-AB&size=1"
    [[ "$body" == *'"total":1'* && "$body" == *'"sku":"FOREIGN-SUPPLIER-PART"'* ]]
    sql <<SQL
DO \$\$
BEGIN
    BEGIN
        INSERT INTO public.product_supplier_references (ecosystem_id, supplier_id, part_number, product_id)
        VALUES ('$tenant', '$supplier', '0012-AB', '$legacy');
        RAISE EXCEPTION 'Database accepted a duplicate supplier part number';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO public.product_supplier_references (ecosystem_id, supplier_id, part_number, product_id)
        VALUES ('$other_tenant', '$supplier', 'Foreign supplier', '$product');
        RAISE EXCEPTION 'Database accepted a cross-workspace reference';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
END \$\$;
SQL
    token=$(fixture_token "$employee")
    fixture_request 200 "$url/$product"
    fixture_request 200 "$url/search?search=12-ab&size=1&page=0"
    [[ "$body" == *'"total":2'* && "$body" == *'"sku":"OTHER-SUPPLIER-PART"'* &&
        "$body" == *'"supplierName":"Other Supplier","partNumber":"0012-AB"'* ]]
    fixture_request 200 "$url/search?search=0012-AB&size=1&page=1"
    [[ "$body" == *'"total":2'* && "$body" == *'"id":"'"$product"'"'* &&
        "$body" == *'"matchedSupplierReferences":['* &&
        "$body" == *'"supplierName":"EMPI","partNumber":"0012-AB"'* &&
        "$body" == *'"supplierName":"EMPI","partNumber":"0012-ab"'* ]]
    fixture_request 200 "$url/search?search=0012-AB&size=1&page=2"
    [[ "$body" == *'"content":[]'* && "$body" == *'"total":2'* ]]
    fixture_request 404 "$url/search?search=0012-AB&warehouseId=$site"
    fixture_request 404 "$url/$product" -X PATCH --data '{"supplierReferences":[]}'
    [[ "$movements" == "$(sql -c 'SELECT to_jsonb(m) FROM public.stock_movements m ORDER BY id')" ]]
    [[ "$sales" == "$(sql -c 'SELECT to_jsonb(t) FROM public.transactions t ORDER BY id')" ]]
)
