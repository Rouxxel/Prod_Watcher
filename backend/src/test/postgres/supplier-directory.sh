#!/usr/bin/env bash
# Run after ./gradlew bootJar. Uses a new disposable Docker Compose project.
set -euo pipefail
cd "$(dirname "$0")"
[[ -f ../../../build/libs/app.jar ]] || { echo "Build backend/build/libs/app.jar first" >&2; exit 1; }
compose=(docker compose -p "prodwatch-suppliers-$$-$RANDOM" -f compose.yaml)
trap '"${compose[@]}" down -v >/dev/null' EXIT
export PRODWATCH_FIXTURE_JWT_SECRET
PRODWATCH_FIXTURE_JWT_SECRET=$(openssl rand -hex 32)
source ./measured-stock.sh

sql() { "${compose[@]}" exec -T db psql -XAtq -v ON_ERROR_STOP=1 -U postgres -d postgres "$@"; }

start_api() {
    "${compose[@]}" "$@" up -d --force-recreate --wait --wait-timeout 150 api || {
        "${compose[@]}" "$@" logs --tail 100 api >&2
        return 1
    }
}

request() {
    local expected=$1 response status
    shift
    response=$("${compose[@]}" exec -T api curl -sS -w '\n%{http_code}' \
        -H "Authorization: Bearer $token" -H 'Content-Type: application/json' "$@")
    status=${response##*$'\n'}
    body=${response%$'\n'*}
    if [[ "$status" != "$expected" ]]; then
        printf 'Expected HTTP %s, obtained %s as %s\n' "$expected" "$status" "$body" >&2
        return 1
    fi
}

tenant=00000000-0000-4000-a000-000000000001
admin=00000000-0000-4000-a000-000000000003
site=00000000-0000-4000-a000-000000000004
product=00000000-0000-4000-a000-000000000005
supplier=00000000-0000-4000-a000-000000000047
manager=00000000-0000-4000-a000-000000000071
other_tenant=00000000-0000-4000-a000-000000000111
other_admin=00000000-0000-4000-a000-000000000113
url=http://127.0.0.1:8080/api/v1

"${compose[@]}" up -d --wait db
"${compose[@]}" exec -T db psql -Xq -v ON_ERROR_STOP=1 -U supabase_admin -d postgres <<'SQL'
CREATE TABLE storage.buckets (
    id text PRIMARY KEY, name text NOT NULL, public boolean, file_size_limit bigint, allowed_mime_types text[]
);
CREATE TABLE storage.objects (id uuid PRIMARY KEY, bucket_id text REFERENCES storage.buckets, name text);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA storage TO postgres;
ALTER TABLE storage.buckets OWNER TO postgres;
ALTER TABLE storage.objects OWNER TO postgres;
SQL
start_api -f compose.supplier-v47.yaml
[[ "$(sql -c 'SELECT version FROM public.flyway_schema_history ORDER BY installed_rank DESC LIMIT 1')" == 47 ]]
sql < ../../../../migrations/fixtures/postgres/seed-workspace.sql
sql <<SQL
INSERT INTO public.suppliers (id, ecosystem_id, name, name_key) VALUES ('$supplier', '$tenant', 'EMPI', 'empi');
INSERT INTO public.product_supplier_references (ecosystem_id, supplier_id, part_number, product_id)
VALUES ('$tenant', '$supplier', '0012-AB', '$product');
INSERT INTO public.ecosystems (id, name) VALUES ('$other_tenant', 'Supplier directory fixture');
INSERT INTO auth.users (id, email) VALUES ('$other_admin', 'other-directory@fixture.invalid');
UPDATE public.profiles SET ecosystem_id = '$other_tenant' WHERE id = '$other_admin';
INSERT INTO public.user_roles (user_id, role) VALUES ('$other_admin', 'admin');
SQL
history=$(sql -c 'SELECT row_to_json(h) FROM public.flyway_schema_history h ORDER BY installed_rank')
movements=$(sql -c 'SELECT row_to_json(m) FROM public.stock_movements m ORDER BY id')

start_api
[[ "$(sql -c 'SELECT version FROM public.flyway_schema_history ORDER BY installed_rank DESC LIMIT 1')" == 48 ]]
[[ "$history" == "$(sql -c "SELECT row_to_json(h) FROM public.flyway_schema_history h WHERE version <> '48' ORDER BY installed_rank")" ]]
token=$(fixture_token "$admin")
request 200 "$url/suppliers/$supplier"
[[ "$body" == *'"name":"EMPI"'* && "$body" == *'"archivedAt":null'* && "$body" == *'"paymentTerms":null'* ]]
request 200 "$url/products/$product"
[[ "$body" == *"\"supplierId\":\"$supplier\""* && "$body" == *'"partNumber":"0012-AB"'* ]]

request 200 "$url/suppliers/$supplier" -X PATCH \
    --data '{"name":"EMPI Parts","contactName":"Ana","contactEmail":"ana@fixture.invalid","contactPhone":"+58 555 0100","paymentTerms":"Net 30"}'
[[ "$body" == *"\"id\":\"$supplier\""* && "$body" == *'"paymentTerms":"Net 30"'* ]]
request 200 "$url/suppliers?search=%20PARTS%20"
[[ "$body" == *'"contactEmail":"ana@fixture.invalid"'* && "$body" == *'"contactPhone":"+58 555 0100"'* ]]
request 200 "$url/products/$product"
[[ "$body" == *"\"supplierId\":\"$supplier\""* && "$body" == *'"supplierName":"EMPI Parts"'* ]]

# Two directory saves race for a normalized name in the same workspace.
race_request() {
    "${compose[@]}" exec -T api curl -sS -o /dev/null -w '%{http_code}' \
        -H "Authorization: Bearer $token" -H 'Content-Type: application/json' "$url/suppliers" \
        --data "{\"name\":\"$1\"}"
}
results=$(mktemp -d)
trap 'rm -f -- "$results/first" "$results/second"; rmdir -- "$results"; "${compose[@]}" down -v >/dev/null' EXIT
race_request 'Second Supplier' > "$results/first" &
first=$!
race_request ' second supplier ' > "$results/second" &
second=$!
wait "$first"
wait "$second"
[[ "$(cat "$results/first" "$results/second")" =~ ^(201422|422201)$ ]]
[[ "$(sql -c "SELECT COUNT(*) FROM public.suppliers WHERE ecosystem_id = '$tenant' AND name_key = 'second supplier'")" == 1 ]]

token=$(fixture_token "$other_admin")
request 200 "$url/suppliers?includeArchived=true&search=empi"
[[ "$body" == '[]' ]]
request 404 "$url/suppliers/$supplier"
request 404 "$url/suppliers/$supplier" -X PATCH --data '{"name":"Other"}'
request 404 "$url/suppliers/$supplier/archive" -X POST
request 201 "$url/suppliers" --data '{"name":"EMPI Parts"}'
token=$(fixture_token "$manager")
request 403 "$url/suppliers"
request 403 "$url/suppliers/$supplier" -X PATCH --data '{"name":"Unapproved"}'
request 403 "$url/suppliers/$supplier/archive" -X POST

token=$(fixture_token "$admin")
request 200 "$url/suppliers/$supplier/archive" -X POST
archived=$body
request 200 "$url/suppliers/$supplier/archive" -X POST
[[ "$body" == "$archived" ]]
request 200 "$url/suppliers?search=empi"
[[ "$body" == '[]' ]]
request 200 "$url/suppliers?includeArchived=true&search=empi"
[[ "$body" == *'"name":"EMPI Parts"'* && "$body" != *'"archivedAt":null'* ]]
request 200 "$url/products/$product"
[[ "$body" == *"\"supplierId\":\"$supplier\""* && "$body" == *'"partNumber":"0012-AB"'* ]]
[[ "$movements" == "$(sql -c 'SELECT row_to_json(m) FROM public.stock_movements m ORDER BY id')" ]]
echo 'Verified V47 to V48 upgrade, supplier directory authorization and lifecycle, concurrent creation, and existing links and provider labels.'
