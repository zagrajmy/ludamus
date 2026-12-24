#!/usr/bin/env bash
# Recreates the e2e database the way `mise run test:e2e:prep` does.
# Run from the repository root: bash laravel-rust/scripts/reseed.sh
# With E2E_DATABASE_URL=postgres://user:password@host:port/name it seeds that Postgres database
# instead (dropped and made again), for the harness's Postgres mode (laravel-rust/harness/servers.ts).
set -euo pipefail

for port in 8000 8001; do
  if ss -ltn "sport = :$port" | grep -q LISTEN; then
    echo "A server is listening on :$port; stop it before reseeding." >&2
    exit 1
  fi
done

set -a
. ./.env.e2e
set +a
if [ -n "${E2E_DATABASE_URL:-}" ]; then
  url=${E2E_DATABASE_URL#postgres://}
  url=${url#postgresql://}
  credentials=${url%%@*}
  location=${url#*@}
  export USE_POSTGRES=1
  export DB_USER=${credentials%%:*} DB_PASSWORD=${credentials#*:}
  export DB_NAME=${location#*/}
  host_port=${location%%/*}
  export DB_HOST=${host_port%%:*} DB_PORT=${host_port#*:}
  [ "$DB_PORT" = "$host_port" ] && DB_PORT=5432
  maintenance="postgres://$credentials@$host_port/postgres"
  psql -q "$maintenance" -c "DROP DATABASE IF EXISTS \"$DB_NAME\" WITH (FORCE)"
  psql -q "$maintenance" -c "CREATE DATABASE \"$DB_NAME\""
fi
export COVERAGE_FILE="$PWD/.coverage.e2e"
export PATH="$PWD/.venv/bin:$PATH"

rm -f ./dev.e2e.sqlite3*
rm -rf ./tests/e2e/.e2e-mail

# Reads nothing the seed writes, so it runs beside it.
aubr -C src/ludamus/client build &
client_build=$!
# A seed that fails still waits for it, so that no build outlives this script.
trap wait EXIT

django-admin migrate --noinput
django-admin createcachetable
django-admin downloadvendor
django-admin compilemessages -l pl

python tests/e2e/scripts/bootstrap_data.py
python tests/e2e/scripts/bootstrap_facilitators.py
python tests/e2e/scripts/bootstrap_timetable.py
python tests/e2e/scripts/bootstrap_confirmations.py
python tests/e2e/scripts/bootstrap_dynamic_fields.py
python tests/e2e/scripts/bootstrap_worst_case.py

wait "$client_build"

date -u +"seeded at %Y-%m-%dT%H:%M:%SZ"
