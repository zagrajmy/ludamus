#!/usr/bin/env bash
# The Laravel Rust server again on :8001 with a registrable parent domain
# (ludamus.localhost), for the shared-parent cookie specs. Set
# E2E_PRIVACY_SERVER_COMMAND="bash laravel-rust/scripts/e2e-privacy-server.sh"
# and the privacy spec starts it the way it starts Django's
# `mise run test:e2e:serve:privacy`. It shares the e2e database, the captured
# mail and the SSR sidecar with the server on :8000, which must be up already.
set -euo pipefail
cd "$(dirname "$0")/.."
repo="$(cd .. && pwd)"

# The rest of .env.e2e (PostHog, Parley, Stripe, Auth0) as the harness hands
# it to the server on :8000; the lines below override what differs.
set -a
. "$repo/.env.e2e"
set +a

export APP_DEBUG=false
export APP_ENV=production
APP_KEY="base64:$(openssl rand -base64 32)"
export APP_KEY
export APP_URL=http://localhost:8001
export DATABASE_URL="sqlite://$repo/dev.e2e.sqlite3?mode=rw"
export DJANGO_SECRET_KEY="$SECRET_KEY"
export INERTIA_SSR=true
export LOG_LEVEL=warn
export MAIL_FILE_DIR="$repo/tests/e2e/.e2e-mail"
export MAIL_MAILER=file
export POSTHOG_HOST=https://eu.i.posthog.com
export ROOT_DOMAIN=ludamus.localhost:8001
export SERVER_PORT=8001
export SESSION_COOKIE_DOMAIN=.ludamus.localhost
export SESSION_DRIVER=file
exec target/release/zagrajmy-rust
