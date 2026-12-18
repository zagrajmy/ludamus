#!/usr/bin/env bash
# Seeds the benchmark data with Django's own e2e prep and runs the rounds BENCHMARKS.md reports.
# usage (from the repo root, with Postgres up, the release binary and the SSR bundle built):
#   bash laravel-rust/benchmarks/run.sh seed
#   bash laravel-rust/benchmarks/run.sh measure <label> <out.jsonl> <rounds> "<servers>" [bench.mjs args]
# Servers: rust-sqlite, rust-pg, django-pg. Ports 8000, 8001 (the seed) and 13714 (the SSR
# sidecar) must be free. BENCH_LOCK names a file to flock around each unit when the machine is
# shared; BENCH_QUIET (default 1.5) is the one-minute load a unit waits for, up to ten minutes.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
WORK=${BENCH_WORK:-${TMPDIR:-/tmp}/zagrajmy-bench}
PG=${BENCH_POSTGRES:-postgres://postgres:postgres@localhost:5432}
export BENCH_WORK=$WORK BENCH_POSTGRES=$PG
mkdir -p "$WORK"

seed() {
  cd "$ROOT"
  bash laravel-rust/scripts/reseed.sh
  mkdir -p "$WORK/seed-sqlite" "$WORK/seed-pg"
  cp dev.e2e.sqlite3 "$WORK/seed-sqlite/db.sqlite3"
  cp tests/e2e/.auth-state*.json "$WORK/seed-sqlite/"
  psql -q "$PG/postgres" -c 'DROP DATABASE IF EXISTS bench44_pg_pristine WITH (FORCE)'
  E2E_DATABASE_URL=$PG/bench44_pg bash laravel-rust/scripts/reseed.sh
  psql -q "$PG/postgres" -c 'CREATE DATABASE bench44_pg_pristine TEMPLATE bench44_pg' \
    -c 'DROP DATABASE bench44_pg WITH (FORCE)'
  # NOTE: a production database has planner statistics; a fresh seed has none until autovacuum.
  psql -q "$PG/bench44_pg_pristine" -c 'VACUUM ANALYZE'
  cp tests/e2e/.auth-state*.json "$WORK/seed-pg/"
  # An organiser token for the event-scoped MCP endpoint: e2e-manager, the root sphere,
  # frostfire-con. Both seeds number these rows alike.
  token=$(
    set -a
    . ./.env.e2e
    set +a
    IN_TESTS=False DB_NAME="$WORK/seed-sqlite/db.sqlite3" .venv/bin/python -c '
import django
django.setup()
from ludamus.gates.web.django.mcp.tokens import mint_organizer_token
from ludamus.links.db.django.models import Event, User
event = Event.objects.get(slug="frostfire-con")
manager = User.objects.get(username="e2e-manager")
print(mint_organizer_token(user_id=manager.id, sphere_id=event.sphere_id, event_id=event.id))
' | tail -n 1
  )
  session=$(node -e '
const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync(process.argv[1]);
console.log(db.prepare("SELECT id FROM session WHERE slug = ?").get("seat-available-demo").id);
' "$WORK/seed-sqlite/db.sqlite3" 2>/dev/null)
  user=$(node -e '
const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync(process.argv[1]);
console.log(db.prepare("SELECT id FROM user WHERE username = ?").get("e2e-tester").id);
' "$WORK/seed-sqlite/db.sqlite3" 2>/dev/null)
  cat > "$WORK/setup.json" <<EOF
{"eventPath":"/event/autumn-open/","densePath":"/event/kapitularz-2025-anonymized/",
 "sessionPath":"/event/enroll-states/session/$session/enrollment/","userId":$user,
 "facilitatorsPath":"/panel/event/frostfire-con/facilitators/",
 "timetablePath":"/panel/event/kapitularz-2025-anonymized/timetable/",
 "proposalsPath":"/panel/event/kapitularz-2025-anonymized/proposals/",
 "mcpEvent":"frostfire-con","mcpToken":"$token"}
EOF
  date -u +"seeded at %FT%TZ"
}

measure() {
  local label=$1 out=$2 rounds=$3
  read -r -a servers <<< "$4"
  shift 4
  local count=${#servers[@]}
  for round in $(seq 1 "$rounds"); do
    for index in $(seq 0 $((count - 1))); do
      # The order turns each round, so a slow stretch of the machine lands on every server.
      local server=${servers[$(((index + round - 1) % count))]}
      for _ in $(seq 1 120); do
        awk -v quiet="${BENCH_QUIET:-1.5}" '{exit !($1 < quiet)}' /proc/loadavg && break
        sleep 5
      done
      echo "$(date -u +%T) round $round $server, load $(cut -d' ' -f1-3 /proc/loadavg)"
      (
        [ -n "${BENCH_LOCK:-}" ] && flock 9
        node "$ROOT/laravel-rust/benchmarks/bench.mjs" --server "$server" --round "$round" \
          --label "$label" --out "$out" "$@"
      ) 9>"${BENCH_LOCK:-/dev/null}"
    done
  done
}

case ${1:-} in
  seed) seed ;;
  measure) shift && measure "$@" ;;
  *) sed -n '2,8p' "$0" && exit 2 ;;
esac
