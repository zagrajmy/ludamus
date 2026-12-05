#!/usr/bin/env bash
# Recreates the e2e database the way `mise run test:e2e:prep` does.
# Run from the repository root: bash experiment/scripts/reseed.sh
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
export COVERAGE_FILE="$PWD/.coverage.e2e"
export PATH="$PWD/.venv/bin:$PATH"

rm -f ./dev.e2e.sqlite3*
rm -rf ./tests/e2e/.e2e-mail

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

aubr -C src/ludamus/client build

date -u +"seeded at %Y-%m-%dT%H:%M:%SZ"
