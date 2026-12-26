#!/usr/bin/env bash
# Sourced after measured-stock.sh for its HTTP assertion and fixture token helpers.
check_sale_quote() {
    local workspace=00000000-0000-4000-a000-000000000001
    local admin=00000000-0000-4000-a000-000000000003
    local site=00000000-0000-4000-a000-000000000004
    local api=http://127.0.0.1:8080/api/v1/transactions
    local key=00000000-0000-4000-c000-000000000092
    local token response status body draft first second sale
    token=$(fixture_token "$admin")
    sql <<'SQL'
INSERT INTO tax_categories (ecosystem_id, code)
SELECT id, code FROM ecosystems CROSS JOIN (VALUES ('quote-standard'), ('quote-reduced')) AS c(code)
WHERE id = '00000000-0000-4000-a000-000000000001';
INSERT INTO tax_rates (ecosystem_id, category_code, effective_from, rate, exempt)
SELECT ecosystem_id, code, '2000-01-01', CASE code WHEN 'quote-standard' THEN 0.19 ELSE 0.07 END, false
FROM tax_categories WHERE code IN ('quote-standard', 'quote-reduced');
INSERT INTO products (ecosystem_id, default_warehouse_id, name, sku, category, price, price_currency, tax_category_code, price_convention)
SELECT ecosystem_id, id, code, code, 'General', price, 'EUR', code, 'GROSS' FROM warehouses
CROSS JOIN (VALUES ('quote-standard',11.90), ('quote-reduced',10.70)) AS item(code,price)
WHERE id = '00000000-0000-4000-a000-000000000004';
INSERT INTO stock_movements (ecosystem_id, product_id, user_id, type, qty, to_warehouse_id, provider)
SELECT ecosystem_id, id, '00000000-0000-4000-a000-000000000003', 'IN', 5, default_warehouse_id, 'Quote fixture'
FROM products WHERE sku IN ('quote-standard','quote-reduced');
SQL
    first=$(sql -c "SELECT id FROM products WHERE ecosystem_id='$workspace' AND sku='quote-standard'")
    second=$(sql -c "SELECT id FROM products WHERE ecosystem_id='$workspace' AND sku='quote-reduced'")
    fixture_request 200 "$api/quote" --data "{\"items\":[{\"productId\":\"$first\",\"qty\":1,\"warehouseId\":\"$site\"},{\"productId\":\"$second\",\"qty\":1}]}"
    draft=$body
    fixture_request 201 "$api" -H "Idempotency-Key: $key" --data "$draft"
    sale=$(sql -c "SELECT id FROM transactions WHERE items->0->>'sku'='quote-standard' AND subtotal=20 AND tax=2.60 AND total=22.60 AND (items->1->'amounts'->>'net')::numeric=10")
    [[ -n "$sale" ]]
    sql -c "UPDATE products SET price=12 WHERE id='$first'"
    fixture_request 422 "$api" --data "$draft"
    grep -Fq '"code":"CART_PRICE_CHANGED"' <<<"$body"
    fixture_request 201 "$api" -H "Idempotency-Key: $key" --data "$draft"
    grep -Fq "$sale" <<<"$body"
    fixture_request 200 "$api/$sale"
    grep -Eq '"total":22\.60*([,}])' <<<"$body"
    grep -Fq '"categoryCode":"quote-standard"' <<<"$body"
}
