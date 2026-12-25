#!/usr/bin/env bash
# Sourced by fresh-install.sh with an isolated database and a random fixture signing key.

fixture_base64url() {
    openssl base64 -A | tr '+/' '-_' | tr -d '='
}

fixture_token() {
    local user=$1 unsigned token
    unsigned="$(printf '%s' '{"alg":"HS256","typ":"JWT"}' | fixture_base64url).$(printf '{"sub":"%s"}' "$user" | fixture_base64url)"
    token="$unsigned.$(printf '%s' "$unsigned" | openssl dgst -sha256 -hmac "$PRODWATCH_FIXTURE_JWT_SECRET" -binary | fixture_base64url)"
    printf '%s' "$token"
}

check_measured_stock() {
    local user=00000000-0000-4000-a000-000000000003
    local site=00000000-0000-4000-a000-000000000004
    local piece=00000000-0000-4000-a000-000000000005
    local legacy=00000000-0000-4000-a000-000000000006
    local kg=00000000-0000-4000-a000-000000000007
    local unsigned token response status body url=http://127.0.0.1:8080/api/v1

    sql <<'SQL'
INSERT INTO public.user_roles (user_id, role)
VALUES ('00000000-0000-4000-a000-000000000003', 'admin');

INSERT INTO public.products
    (id, ecosystem_id, default_warehouse_id, name, sku, category, price, base_unit, quantity_precision)
VALUES ('00000000-0000-4000-a000-000000000007', '00000000-0000-4000-a000-000000000001',
        '00000000-0000-4000-a000-000000000004', 'Fixture Coffee', 'MEASURED-COFFEE', 'General', 13.99, 'KG', 3);

DO $$
DECLARE
    fixture record;
BEGIN
    FOR fixture IN SELECT * FROM (VALUES
        ('00000000-0000-4000-a000-000000000005'::uuid, 0.75),
        ('00000000-0000-4000-a000-000000000007'::uuid, 0.7501)
    ) AS invalid(product_id, qty)
    LOOP
        BEGIN
            INSERT INTO public.stock_movements (ecosystem_id, product_id, user_id, type, qty, to_warehouse_id, provider)
            VALUES ('00000000-0000-4000-a000-000000000001', fixture.product_id,
                    '00000000-0000-4000-a000-000000000003', 'IN', fixture.qty,
                    '00000000-0000-4000-a000-000000000004', 'Fixture supplier');
            RAISE EXCEPTION 'Database accepted invalid quantity %', fixture.qty;
        EXCEPTION WHEN check_violation THEN
            NULL;
        END;
    END LOOP;
END $$;
SQL

    token=$(fixture_token "$user")

    fixture_request() {
        local expected_status=$1
        shift
        response=$("${compose[@]}" exec -T api curl -sS -w '\n%{http_code}' \
            -H "Authorization: Bearer $token" -H 'Content-Type: application/json' "$@")
        status=${response##*$'\n'}
        body=${response%$'\n'*}
        if [[ "$status" != "$expected_status" ]]; then
            printf 'Expected HTTP %s, obtained %s as %s\n' "$expected_status" "$status" "$body" >&2
            return 1
        fi
    }

    fixture_sale() {
        printf '{"items":[{"productId":"%s","name":"%s","sku":"%s","qty":%s,"unitPrice":%s,"warehouseId":"%s"}],"subtotal":%s,"tax":%s,"total":%s}' \
            "$1" "$2" "$3" "$4" "$5" "$site" "$6" "$7" "$8"
    }

    fixture_request 200 "$url/transactions/$legacy"
    grep -Eq '"qty":1([,}])' <<<"$body"
    fixture_request 201 "$url/stock-movements" --data \
        "{\"type\":\"IN\",\"productId\":\"$kg\",\"toWarehouseId\":\"$site\",\"qty\":1.000,\"provider\":\"Fixture supplier\"}"
    grep -Eq '"qty":1(\.0+)?([,}])' <<<"$body"

    fixture_request 422 "$url/transactions" --data \
        "$(fixture_sale "$piece" Fixture MIGRATION-FIXTURE 0.75 9999999999.99 0 0 0)"
    grep -Fq '"code":"INVALID_QUANTITY"' <<<"$body"
    fixture_request 422 "$url/transactions" --data \
        "$(fixture_sale "$kg" 'Fixture Coffee' MEASURED-COFFEE 0.7501 13.99 10.49 0.79 11.28)"
    grep -Fq '"code":"INVALID_QUANTITY"' <<<"$body"
    fixture_request 422 "$url/transactions" --data \
        "$(fixture_sale "$kg" 'Fixture Coffee' MEASURED-COFFEE 0.750 13.99 10.50 0.79 11.29)"

    fixture_request 201 "$url/transactions" --data \
        "$(fixture_sale "$kg" 'Fixture Coffee' MEASURED-COFFEE 0.750 13.99 10.49 0.79 11.28)"
    grep -Eq '"qty":0\.750*([,}])' <<<"$body"
    grep -Eq '"subtotal":10\.490*([,}])' <<<"$body"
    grep -Eq '"tax":0\.790*([,}])' <<<"$body"
    grep -Eq '"total":11\.280*([,}])' <<<"$body"

    fixture_request 200 "$url/products/$kg"
    grep -Eq '"stock":0\.250*([,}])' <<<"$body"
    fixture_request 409 "$url/transactions" --data \
        "$(fixture_sale "$kg" 'Fixture Coffee' MEASURED-COFFEE 0.251 13.99 3.51 0.26 3.77)"
    grep -Eq '"requested":0\.2510*([,}])' <<<"$body"
    grep -Eq '"available":0\.250*([,}])' <<<"$body"

    sql <<'SQL'
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM public.inventory_balances
                   WHERE product_id = '00000000-0000-4000-a000-000000000007' AND quantity = 0.250)
       OR NOT EXISTS (SELECT FROM public.product_stock_summary
                      WHERE product_id = '00000000-0000-4000-a000-000000000007' AND quantity = 0.250) THEN
        RAISE EXCEPTION 'Expected both ledger views to hold 0.250 kg';
    END IF;

    IF NOT EXISTS (SELECT FROM public.transactions WHERE items -> 0 ->> 'sku' = 'MEASURED-COFFEE'
                     AND (items -> 0 -> 'qty') = '0.750'::jsonb
                     AND subtotal = 10.49 AND tax = 0.79 AND total = 11.28) THEN
        RAISE EXCEPTION 'Expected exact persisted measured checkout';
    END IF;

    BEGIN
        UPDATE public.products SET quantity_precision = 1 WHERE id = '00000000-0000-4000-a000-000000000007';
        RAISE EXCEPTION 'Database accepted precision incompatible with prior movement';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;
END $$;
SQL
}
