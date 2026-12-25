#!/usr/bin/env bash
# Sourced after a healthy startup in the disposable fresh-install fixture.
check_pool_recovery() {
    local sessions="datname = current_database() AND application_name = 'prodwatch-fixture'"
    local baseline=10 deadline=$((SECONDS + 40)) sample='' pids closed response replaced elapsed
    local cutoff warnings

    # An idle session can have been borrowed very recently. Wait until all ten
    # have been returned for a second so Hikari will validate them on checkout.
    # sql always executes inside the database created by this Compose project.
    until [[ -n "$sample" ]]; do
        sample=$(sql -F ' ' -c "WITH candidates AS MATERIALIZED (
                SELECT pid, state = 'idle' AND state_change < statement_timestamp() - interval '1 second' AS ready
                FROM pg_stat_activity WHERE $sessions
            ), closed AS MATERIALIZED (
                SELECT pid, pg_terminate_backend(pid, 1000) AS success FROM candidates
                WHERE (SELECT count(*) = $baseline AND bool_and(ready) FROM candidates)
            )
            SELECT extract(epoch FROM statement_timestamp()), string_agg(pid::text, ','), count(*) FILTER (WHERE success)
            FROM closed HAVING count(*) > 0")
        if (( SECONDS >= deadline )); then
            echo 'Timed out waiting for the fixture pool to become idle' >&2
            return 1
        fi
        [[ -n "$sample" ]] || sleep 0.2
    done

    read -r cutoff pids closed <<< "$sample"
    [[ "$closed" == "$baseline" ]] || { echo "Only $closed of $baseline idle sessions closed" >&2; return 1; }

    response=$("${compose[@]}" exec -T api curl -fsS --max-time 32 \
        --write-out '\nHTTP %{http_code}, request latency %{time_total}s\n' \
        http://127.0.0.1:8080/api/v1/health)
    grep -Eq '"database"[[:space:]]*:[[:space:]]*"connected"' <<< "$response"
    echo "$response"
    warnings=$("${compose[@]}" logs --no-color api | awk '/Failed to validate connection/ {n++} END {print n+0}')
    echo "Hikari closed-connection validation warnings observed: $warnings."
    echo "Pool acquisition timeout 30s; HTTP probe deadline 32s."

    deadline=$((SECONDS + 40))
    while :; do
        read -r replaced elapsed < <(sql -F ' ' -c "SELECT count(*),
            coalesce(round(extract(epoch FROM (max(backend_start) - to_timestamp($cutoff)))::numeric, 3), 0)
            FROM pg_stat_activity WHERE $sessions AND pid NOT IN ($pids)")
        [[ "$replaced" == "$baseline" ]] && break
        if (( SECONDS >= deadline )); then
            echo "Only $replaced of $baseline replacement sessions appeared" >&2
            return 1
        fi
        sleep 0.5
    done
    echo "PostgreSQL replaced $replaced of $closed sessions; last replacement started ${elapsed}s after the pre-closure sample."
}
