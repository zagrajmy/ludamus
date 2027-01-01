#!/usr/bin/env bash
# Seeds the benchmark data with Django's own e2e prep and runs the rounds BENCHMARKS.md reports.
# usage (from the repo root, with Postgres up, the release binary and the SSR bundle built):
#   bash laravel-rust/benchmarks/run.sh seed # set LUDAMUS_LEGACY_ROOT to the isolated 0214 checkout
#   bash laravel-rust/benchmarks/run.sh measure <label> <out.jsonl> <rounds> "<servers>" [bench.mjs args]
# Servers: rust-sqlite, rust-pg. Ports 8000, 8001 (the seed) and 13714 (the SSR
# sidecar) must be free. BENCH_LOCK names a file to flock around each unit when the machine is
# shared; BENCH_QUIET (default 1.5) is the one-minute load a unit waits for, up to ten minutes.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
WORK=${BENCH_WORK:-${TMPDIR:-/tmp}/zagrajmy-bench}
PG=${BENCH_POSTGRES:-postgres://postgres:postgres@localhost:5432}
export BENCH_WORK=$WORK BENCH_POSTGRES=$PG
mkdir -p "$WORK"

seed() {
  cd "${LUDAMUS_LEGACY_ROOT:?Set the path of the isolated 0214 checkout}"
  [ -f pyproject.toml ] || exit 2
  exec bash laravel-rust/benchmarks/run.sh seed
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
