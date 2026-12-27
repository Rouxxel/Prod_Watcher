#!/usr/bin/env bash
# Sourced by the disposable fresh-install fixture after inventory-report checks.
check_restore_rehearsal() (
    set -euo pipefail
    local evidence=${PRODWATCH_RESTORE_EVIDENCE:?Set PRODWATCH_RESTORE_EVIDENCE to a new evidence directory}
    mkdir "$evidence"
    local -a restore_project=(docker compose -p "prodwatch-restore-$$-$RANDOM" -f compose.yaml -f compose.recovery.yaml)
    trap '"${restore_project[@]}" down -v >/dev/null' EXIT

    local admin=00000000-0000-4000-a000-000000000003
    local worker=00000000-0000-4000-a000-000000000071
    local site=00000000-0000-4000-a000-000000000072
    local sku=00000000-0000-4000-a000-000000000110
    local tenant=00000000-0000-4000-a000-000000000001
    local dispatch=00000000-0000-4000-a000-000000000111
    local new_movement=00000000-0000-4000-a000-000000000113
    local new_resolution=00000000-0000-4000-a000-000000000114
    local new_audit=00000000-0000-4000-a000-000000000115
    local token response status body source_cutoff restored_cutoff side
    local api=http://127.0.0.1:8080/api/v1/stock-movements/report
    local as_of query
    audit_stamps_present() {
        sql -c "SELECT EXISTS (
            SELECT 1 FROM pg_attribute WHERE attrelid = 'public.audit_entries'::regclass
            AND attname = 'report_xid' AND NOT attisdropped)"
    }
    report_stamps() {
        sql -c "SELECT 'stock_movements', count(report_xid) FROM public.stock_movements
                UNION ALL SELECT 'shipment_resolutions', count(report_xid) FROM public.shipment_resolutions"
        if [[ "$(audit_stamps_present)" == t ]]; then
            sql -c "SELECT 'audit_entries', count(report_xid) FROM public.audit_entries"
        fi
    }
    # Other inventory fixtures can reassign this synthetic manager to their own warehouse.
    sql -c "DELETE FROM public.warehouse_assignments WHERE user_id='$worker';
            INSERT INTO public.warehouse_assignments VALUES ('$tenant','$worker','$site')"
    # All fixture writes have finished. Compare the same wall-clock cutoff after restoring.
    as_of=$(sql -c "select to_char(current_timestamp at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"')")
    query="asOf=$as_of&productId=$sku"
    printf '%s\n' "$as_of" > "$evidence/cutoff.txt"
    token=$(fixture_token "$worker")
    fixture_request 200 "$api?$query"
    source_cutoff=$(sql -v payload="$body" <<< "SELECT :'payload'::jsonb->>'cutoff'")
    [[ -n "$source_cutoff" ]]
    printf '%s\n' "$body" >"$evidence/source-report.json"
    fixture_request 200 "$api/export.csv?cutoff=$source_cutoff&productId=$sku"
    printf '%s\n' "$body" >"$evidence/source-export.csv"
    [[ "$body" == *"$site"* && "$body" != *00000000-0000-4000-a000-000000000004* ]]

    sql < ../../../../migrations/fixtures/postgres/restore-totals.sql >"$evidence/source-totals.txt"
    sql -c "select current_setting('server_version'), pg_current_snapshot();
        select version from public.flyway_schema_history order by installed_rank desc limit 1;" > "$evidence/source-database.txt"
    local started=${EPOCHREALTIME/./}
    "${compose[@]}" exec -T db pg_dump --format=custom --username=supabase_admin --dbname=postgres >"$evidence/warehouse.dump"
    local dumped=${EPOCHREALTIME/./}
    [[ -s "$evidence/warehouse.dump" ]]
    printf 'Backup size: %s bytes; dump: %d ms\n' "$(wc -c <"$evidence/warehouse.dump")" "$(( (10#$dumped - 10#$started) / 1000 ))" | tee "$evidence/recovery-timing.txt"

    local recovery_start=${EPOCHREALTIME/./}
    "${restore_project[@]}" up --pull never -d --wait db
    local db_ready=${EPOCHREALTIME/./}
    "${restore_project[@]}" exec -T db pg_restore --username=supabase_admin --dbname=postgres \
        --clean --if-exists --exit-on-error --single-transaction <"$evidence/warehouse.dump"
    local restored=${EPOCHREALTIME/./}
    compose=("${restore_project[@]}")
    # Confirm the archive actually carried a source cutoff and all applicable stamps.
    [[ "$(sql -c "SELECT count(*) FROM public.inventory_report_cutoffs WHERE id='$source_cutoff'")" == 1 ]]
    report_stamps >"$evidence/restored-before-reconciliation-stamps.txt"
    awk -F'|' '$2 <= 0 { exit 1 }' "$evidence/restored-before-reconciliation-stamps.txt"
    local reconciliation_start=${EPOCHREALTIME/./}
    sql -f - < ../../../../migrations/operations/reconcile-report-visibility.sql
    local reconciled=${EPOCHREALTIME/./}
    report_stamps >"$evidence/restored-after-reconciliation-stamps.txt"
    awk -F'|' '$2 != 0 { exit 1 }' "$evidence/restored-after-reconciliation-stamps.txt"
    [[ "$(sql -c 'SELECT count(*) FROM public.inventory_report_cutoffs')" == 0 ]]
    start_api
    local api_ready=${EPOCHREALTIME/./}
    printf 'Target DB startup: %d ms; pg_restore: %d ms; reconciliation: %d ms; API readiness after reconciliation: %d ms; total to readiness: %d ms\n' \
        "$(( (10#$db_ready - 10#$recovery_start) / 1000 ))" "$(( (10#$restored - 10#$db_ready) / 1000 ))" \
        "$(( (10#$reconciled - 10#$reconciliation_start) / 1000 ))" \
        "$(( (10#$api_ready - 10#$reconciled) / 1000 ))" \
        "$(( (10#$api_ready - 10#$recovery_start) / 1000 ))" | tee -a "$evidence/recovery-timing.txt"

    sql < ../../../../migrations/fixtures/postgres/restore-totals.sql >"$evidence/restored-totals.txt"
    sql -c "select current_setting('server_version'), pg_current_snapshot();
        select version from public.flyway_schema_history order by installed_rank desc limit 1;" > "$evidence/restored-database.txt"
    diff -u "$evidence/source-totals.txt" "$evidence/restored-totals.txt"
    cat "$evidence/restored-totals.txt"
    fixture_request 404 "$api?cutoff=$source_cutoff&productId=$sku"
    fixture_request 404 "$api/export.csv?cutoff=$source_cutoff&productId=$sku"
    fixture_request 200 "$api?$query"
    printf '%s\n' "$body" >"$evidence/restored-new-report.json"
    restored_cutoff=$(sql -v payload="$body" <<< "SELECT :'payload'::jsonb->>'cutoff'")
    [[ -n "$restored_cutoff" && "$restored_cutoff" != "$source_cutoff" ]]
    for side in source-report restored-new-report; do
        sql -v payload="$(cat "$evidence/$side.json")" <<< "SELECT :'payload'::jsonb - 'cutoff'" > "$evidence/$side-comparable.json"
    done
    diff -u "$evidence/source-report-comparable.json" "$evidence/restored-new-report-comparable.json"
    fixture_request 200 "$api/export.csv?cutoff=$restored_cutoff&productId=$sku"
    printf '%s\n' "$body" >"$evidence/restored-export.csv"
    diff -u "$evidence/source-export.csv" "$evidence/restored-export.csv"
    fixture_request 404 "$api/movements?cutoff=$restored_cutoff&warehouseId=00000000-0000-4000-a000-000000000004"
    token=$(fixture_token "$admin")
    fixture_request 404 "$api?cutoff=$restored_cutoff&productId=$sku"
    token=$(fixture_token "$worker")
    local verified=${EPOCHREALTIME/./}
    printf 'Total to scoped verification: %d ms\n' "$(( (10#$verified - 10#$recovery_start) / 1000 ))" \
        | tee -a "$evidence/recovery-timing.txt"

    # Local posting transactions must be stamped and remain excluded from a
    # restored cutoff, even when their business timestamps precede that cutoff.
    sql <<SQL
INSERT INTO public.stock_movements(id,ecosystem_id,product_id,user_id,type,qty,to_warehouse_id,provider,created_at)
VALUES ('$new_movement','$tenant','$sku','$admin','IN',0.750,'$site','Restore fixture','2024-03-31 17:00:00Z');
INSERT INTO public.shipment_resolutions(id,shipment_id,kind,qty,reason,actor_id,created_at)
VALUES ('$new_resolution','$dispatch','LOSS',0.250,'Restore fixture','$admin','2024-03-31 18:00:00Z');
-- Same as ordinary post-restore writes, attempts to erase either stamp retain it.
UPDATE public.stock_movements SET report_xid=NULL WHERE id='$new_movement';
UPDATE public.shipment_resolutions SET report_xid=NULL WHERE id='$new_resolution';
SQL
    if [[ "$(audit_stamps_present)" == t ]]; then
        sql <<SQL
INSERT INTO public.audit_entries(id,ecosystem_id,user_id,action,entity,entity_id,created_at)
VALUES ('$new_audit','$tenant','$admin','PRODUCT_UPDATED','product','$sku','2024-03-31 17:00:00Z');
UPDATE public.audit_entries SET report_xid=NULL WHERE id='$new_audit';
SQL
        [[ "$(sql -c "SELECT NOT pg_visible_in_snapshot(a.report_xid, c.posting_snapshot)
                          AND pg_visible_in_snapshot(a.report_xid, pg_current_snapshot())
                     FROM public.audit_entries a CROSS JOIN public.inventory_report_cutoffs c
                     WHERE a.id='$new_audit' AND c.id='$restored_cutoff'")" == t ]]
    fi
    report_stamps >"$evidence/restored-after-posting-stamps.txt"
    awk -F'|' '$2 != 1 { exit 1 }' "$evidence/restored-after-posting-stamps.txt"
    fixture_request 200 "$api?cutoff=$restored_cutoff&productId=$sku"
    printf '%s\n' "$body" >"$evidence/restored-pinned-after-posting.json"
    diff -u "$evidence/restored-new-report.json" "$evidence/restored-pinned-after-posting.json"
    fixture_request 200 "$api/export.csv?cutoff=$restored_cutoff&productId=$sku"
    printf '%s\n' "$body" >"$evidence/restored-pinned-after-posting.csv"
    diff -u "$evidence/restored-export.csv" "$evidence/restored-pinned-after-posting.csv"
    fixture_request 200 "$api?$query"
    printf '%s\n' "$body" >"$evidence/restored-new-after-posting.json"
    [[ "$(sql -v old="$(cat "$evidence/restored-new-report.json")" -v new="$body" <<'SQL'
WITH totals AS (
    SELECT :'old'::jsonb->'totals'->0 AS before, :'new'::jsonb->'totals'->0 AS after
)
SELECT (after->>'closing')::numeric = (before->>'closing')::numeric + 0.750
   AND (after->>'inTransit')::numeric = (before->>'inTransit')::numeric - 0.250
FROM totals;
SQL
)" == t ]]
    echo 'Reconciled SQL totals, regenerated scoped reports and CSV matched. Source cutoffs expired, and new cutoffs remained stable across later postings.'
)
