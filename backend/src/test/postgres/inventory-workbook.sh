#!/usr/bin/env bash
# Sourced with the disposable PostgreSQL and API containers running.
check_inventory_workbook() (
    set -euo pipefail
    local tenant=00000000-0000-4000-a000-000000000001 admin=00000000-0000-4000-a000-000000000003
    local worker=00000000-0000-4000-a000-000000000071 north=00000000-0000-4000-a000-000000000004
    local south=ea110000-0000-4000-a000-000000000001 sku=ea110000-0000-4000-a000-000000000002
    local measured=ea110000-0000-4000-a000-000000000003 free=ea110000-0000-4000-a000-000000000004
    local audit=ea110000-0000-4000-a000-000000000005 denied=ea110000-0000-4000-a000-000000000006
    local late=ea110000-0000-4000-a000-000000000007
    local dispatch=ea110000-0000-4000-a000-000000000009 transit=ea110000-0000-4000-a000-000000000010
    local unscoped=ea110000-0000-4000-a000-000000000008
    local api=http://127.0.0.1:8080/api/v1/stock-movements/report
    local token cutoff files denied_status verify_path
    files=$(mktemp -d)
    trap 'rm -f "$files/"*.xlsx "$files/"*.pdf "$files/"*.headers "$files/"*.json; rmdir "$files"' EXIT

    sql <<SQL
UPDATE workspace_settings SET business_time_zone='Europe/Berlin' WHERE ecosystem_id='$tenant';
INSERT INTO warehouses (id,ecosystem_id,name,location) VALUES ('$south','$tenant','Workbook South','Fixture');
INSERT INTO products(id,ecosystem_id,default_warehouse_id,name,sku,category,price,price_currency,base_unit,quantity_precision)
VALUES ('$sku','$tenant','$north','=Fixture & Item','WB-PIECE','Workbook',20,'USD','PIECE',0),
       ('$measured','$tenant','$south','Fixture Coffee','WB-KG','Workbook',3.25,'EUR','KG',3),
       ('$free','$tenant','$south','Fixture Supply','WB-FREE','Workbook',0,'EUR','L',3),
       ('$transit','$tenant','$north','Fixture In Transit','WB-TRANSIT','Workbook',0,'USD','PIECE',0);
INSERT INTO product_barcodes (ecosystem_id,product_id,kind,barcode) VALUES ('$tenant','$sku','BASE','000125');
INSERT INTO products(ecosystem_id,default_warehouse_id,name,sku,category,price,price_currency)
SELECT '$tenant','$north','Workbook ' || n,'WB-PAGE-' || lpad(n::text,3,'0'),'Workbook',0,'USD'
FROM generate_series(1, 110) n;
INSERT INTO stock_movements(ecosystem_id,product_id,user_id,type,qty,to_warehouse_id,provider,created_at)
SELECT '$tenant',id,'$admin','IN',1,'$north','Fixture','2023-03-26 10:00Z'
FROM products WHERE ecosystem_id='$tenant' AND sku LIKE 'WB-PAGE-%';
INSERT INTO stock_movements(ecosystem_id,product_id,user_id,type,qty,to_warehouse_id,provider,created_at)
VALUES ('$tenant','$sku','$admin','IN',50,'$north','Fixture','2023-03-26 10:00Z'),
       ('$tenant','$measured','$admin','IN',2.500,'$south','Fixture','2023-03-25 20:00Z'),
       ('$tenant','$free','$admin','IN',0.125,'$south','Fixture','2023-03-26 11:00Z'),
       ('$tenant','$transit','$admin','IN',2,'$north','Fixture','2023-03-26 11:00Z');
INSERT INTO stock_movements(ecosystem_id,product_id,user_id,type,qty,from_warehouse_id,recipient,created_at)
VALUES ('$tenant','$measured','$admin','OUT',0.375,'$south','Fixture','2023-03-26 11:00Z');
INSERT INTO stock_movements(id,ecosystem_id,product_id,user_id,type,qty,from_warehouse_id,recipient,note,created_at)
VALUES ('$dispatch','$tenant','$transit','$admin','OUT',2,'$north','Fixture','RESTRICTED-SHIPMENT-NOTE','2023-03-26 12:00Z');
INSERT INTO shipments VALUES ('$dispatch','$tenant','$south');
INSERT INTO audit_entries(id,ecosystem_id,user_id,action,entity,entity_id,details,created_at)
VALUES ('$audit','$tenant','$admin','PRODUCT_UPDATED','product','$measured','VISIBLE-AUDIT','2023-03-26 11:00Z'),
       ('$denied','$tenant','$admin','PRODUCT_UPDATED','product','$measured','CROSS-SITE-AUDIT','2023-03-26 11:00Z'),
       ('$unscoped','$tenant','$admin','PRODUCT_UPDATED','product','$measured','UNSCOPED-AUDIT','2023-03-26 11:00Z');
INSERT INTO audit_warehouse_sites VALUES ('$tenant','$audit','$south'),('$tenant','$denied','$south'),
                                         ('$tenant','$denied','$north');
DELETE FROM warehouse_assignments WHERE user_id='$worker';
INSERT INTO warehouse_assignments VALUES ('$tenant','$worker','$south');
SQL

    if [[ "${1:-}" == "--check-pdf" ]]; then
        sql <<SQL
UPDATE warehouses SET name = 'Almacén Sur', location = 'Mérida, Venezuela' WHERE id = '$south';
UPDATE products SET name = 'Café de montaña' WHERE id = '$measured';
INSERT INTO audit_entries(ecosystem_id,user_id,action,entity,entity_id,details,created_at)
SELECT '$tenant','$admin','PRODUCT_UPDATED','product','$sku','Revisión núm. ' || n,'2023-03-26 11:05Z'
FROM generate_series(1, 110) n;
INSERT INTO audit_warehouse_sites (ecosystem_id, audit_id, warehouse_id)
SELECT '$tenant', id, '$north' FROM audit_entries
WHERE ecosystem_id = '$tenant' AND details LIKE 'Revisión núm. %';
SQL
    fi

    download_sheet() {
        local output=$1
        shift
        "${compose[@]}" exec -T api curl -fsS -H "Authorization: Bearer $token" "$@" > "$output"
    }
    sheet_cutoff() {
        local response
        response=$("${compose[@]}" exec -T api curl -fsS -H "Authorization: Bearer $token" "$api?businessDay=2023-03-26&size=1")
        sql -v payload="$response" <<< "select :'payload'::jsonb->>'cutoff'"
    }

    check_pdfs() {
        local prefix=$1 site=$2 language section file
        for language in en es; do
            download_sheet "$files/$prefix-$language.xlsx" "$api/export.xlsx?cutoff=$cutoff$site&language=$language"
            for section in full products warehouses stock-movements inventory-audit; do
                file="$files/$prefix-$language-$section"
                download_sheet "$file.pdf" -D /dev/stderr \
                    "$api/export.pdf?cutoff=$cutoff$site&language=$language&section=$section" 2>"$file.headers"
                grep -qi '^Content-Type: application/pdf' "$file.headers"
                grep -qi '^Content-Disposition: attachment; filename=' "$file.headers"
                grep -qi "^X-Report-Cutoff: $cutoff" "$file.headers"
                grep -qi '^Cache-Control: no-store' "$file.headers"
            done
        done
    }

    token=$(fixture_token "$admin")
    cutoff=$(sheet_cutoff)
    sql <<SQL
INSERT INTO stock_movements(ecosystem_id,product_id,user_id,type,qty,to_warehouse_id,provider,created_at)
VALUES ('$tenant','$sku','$admin','IN',25,'$north','LATE-POSTING','2023-03-26 12:30Z');
INSERT INTO audit_entries(id,ecosystem_id,user_id,action,entity,entity_id,details,created_at)
VALUES ('$late','$tenant','$admin','PRODUCT_UPDATED','product','$sku','LATE-AUDIT','2023-03-26 12:30Z');
INSERT INTO audit_warehouse_sites VALUES ('$tenant','$late','$north');
SQL
    download_sheet "$files/admin.xlsx" "$api/export.xlsx?cutoff=$cutoff"
    local admin_cutoff=$cutoff
    if [[ "${1:-}" == "--check-pdf" ]]; then check_pdfs admin ""; fi
    token=$(fixture_token "$worker")
    cutoff=$(sheet_cutoff)
    download_sheet "$files/worker.xlsx" "$api/export.xlsx?cutoff=$cutoff&warehouseId=$south&language=es"
    denied_status=$("${compose[@]}" exec -T api curl -sS -o /dev/null -w '%{http_code}' \
        -H "Authorization: Bearer $token" "$api/export.xlsx?cutoff=$cutoff&warehouseId=$north")
    [[ "$denied_status" == 404 ]]
    verify_path=$files
    if command -v cygpath >/dev/null; then verify_path=$(cygpath -am "$files"); fi
    "${PRODWATCH_FIXTURE_PYTHON:-python3}" ./verify-inventory-workbook.py "$verify_path/admin.xlsx" "$verify_path/worker.xlsx" "$north" "$south"

    if [[ "${1:-}" == "--check-pdf" ]]; then
        local section response status
        check_pdfs worker "&warehouseId=$south"
        for section in full products warehouses stock-movements inventory-audit; do
            status=$("${compose[@]}" exec -T api curl -sS -o /dev/null -w '%{http_code}' \
                -H "Authorization: Bearer $token" "$api/export.pdf?cutoff=$cutoff&warehouseId=$north&section=$section")
            [[ "$status" == 404 ]]
        done
        status=$("${compose[@]}" exec -T api curl -sS -o /dev/null -w '%{http_code}' \
            -H "Authorization: Bearer $token" "$api/export.pdf?cutoff=$admin_cutoff")
        [[ "$status" == 404 ]]
        status=$("${compose[@]}" exec -T api curl -sS -o /dev/null -w '%{http_code}' "$api/export.pdf")
        [[ "$status" == 401 ]]
        response=$("${compose[@]}" exec -T api curl -sS -o /dev/stdout -w '\n%{http_code}' \
            -H "Authorization: Bearer $token" "$api/export.pdf?cutoff=$cutoff&section=unknown")
        [[ "$response" == *REPORT_INVALID_SECTION* && "$response" == *$'\n422' ]]

        sql <<SQL
DELETE FROM warehouse_assignments WHERE user_id='$worker';
SQL
        download_sheet "$files/empty-es.xlsx" "$api/export.xlsx?cutoff=$cutoff&language=es"
        download_sheet "$files/empty-es-full.pdf" "$api/export.pdf?cutoff=$cutoff&language=es"
        "${PRODWATCH_FIXTURE_PYTHON:-python3}" ./verify-inventory-pdf.py "$verify_path" "$admin_cutoff" "$cutoff" "$north" "$south"
    fi
)
