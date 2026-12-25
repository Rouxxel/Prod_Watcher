#!/usr/bin/env bash
# Run after ./gradlew bootJar. Requires Docker Compose v2 or newer.
set -euo pipefail
if (( $# > 1 )) || [[ -n "${1:-}" && "$1" != "--check-pool-recovery" ]]; then
    echo "Usage: $0 [--check-pool-recovery]" >&2
    exit 2
fi
cd "$(dirname "$0")"
[[ -f ../../../build/libs/app.jar ]] || { echo "Build backend/build/libs/app.jar first" >&2; exit 1; }
compose=(docker compose -p "prodwatch-test-$$-$RANDOM" -f compose.yaml)
trap '"${compose[@]}" down -v >/dev/null' EXIT
sql() { "${compose[@]}" exec -T db psql -XAtq -v ON_ERROR_STOP=1 -U postgres -d postgres "$@"; }

"${compose[@]}" up -d --wait db
# The database image includes Supabase Auth. These two Storage API tables supply
# the bucket and object contract used by the application migrations.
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

start_api() {
    "${compose[@]}" up -d --force-recreate --wait --wait-timeout 150 api || {
        "${compose[@]}" logs --tail 140 api >&2
        return 1
    }
}
history() { sql -c "SELECT row_to_json(h) FROM public.flyway_schema_history h ORDER BY installed_rank"; }

start_api
[[ "$(sql -c "SELECT count(*) FROM public.flyway_schema_history WHERE version = '26' AND success")" == 1 ]]
sql -c "SELECT entity_label FROM public.audit_entries LIMIT 0"
sql -c "INSERT INTO public.ecosystems (id,name) VALUES ('00000000-0000-4000-a000-000000000001','Restart fixture')"
before="$(history)"
start_api
[[ "$before" == "$(history)" ]]
[[ "$(sql -c "SELECT name FROM public.ecosystems WHERE id='00000000-0000-4000-a000-000000000001'")" == 'Restart fixture' ]]
echo 'Fresh migration, database health, history and data across restart passed.'

if [[ "${1:-}" == "--check-pool-recovery" ]]; then
    source ./pool-recovery.sh
    check_pool_recovery
fi
