#!/usr/bin/env bash
# Runs the production image (docker/rust.Dockerfile) the way Coolify would and checks what a
# deploy relies on: it migrates an empty Postgres, serves as a non-root user on a read-only
# root filesystem, answers /healthz/, renders a page on the server, proxies to an upstream,
# brings a killed SSR sidecar back, and exits 0 on SIGTERM inside the stop grace.
#   bash laravel-rust/scripts/image-check.sh <image>
# Needs docker only. Everything it starts is on a network of its own and is removed at the end.
set -euo pipefail

IMAGE="${1:?usage: image-check.sh <image>}"
PORT="${IMAGE_CHECK_PORT:-8090}"
NAME="rust-image-check-$$"
NETWORK="$NAME"
GRACE_SECONDS=30
ORIGIN="http://localhost:$PORT"

say() { printf '\n== %s\n' "$*"; }

fail() {
  printf 'FAILED: %s\n' "$*" >&2
  docker logs "$NAME-app" 2>&1 | tail -n 40 >&2 || true
  exit 1
}

cleanup() {
  docker rm -f "$NAME-app" "$NAME-db" "$NAME-upstream" > /dev/null 2>&1 || true
  docker network rm "$NETWORK" > /dev/null 2>&1 || true
  rm -f "$ENV_FILE" "$ENV_FILE.html"
}

ENV_FILE="$(mktemp)"
trap cleanup EXIT

# Django's names, as the deploy's env payload carries them (.env.schema).
cat > "$ENV_FILE" << EOF
ENV=production
DEBUG=false
SECRET_KEY=image-check-secret-key-not-used-anywhere-else
ALLOWED_HOSTS=localhost
ROOT_DOMAIN=localhost:$PORT
SESSION_COOKIE_DOMAIN=localhost
AUTH0_DOMAIN=tenant.test
AUTH0_CLIENT_ID=client-id
AUTH0_CLIENT_SECRET=client-secret
EMAIL_URL=consolemail://
USE_POSTGRES=true
DB_HOST=$NAME-db
DB_PORT=5432
DB_NAME=image_check
DB_USER=postgres
DB_PASSWORD=postgres
DJANGO_UPSTREAM=http://$NAME-upstream:9000
ROLLOUT_DEFAULT=rust
GIT_COMMIT_SHA=imagecheck
EOF

# The container's limits in production: no capabilities, no new privileges, nothing writable
# but the two places the server keeps files and /tmp.
HARDENED=(
  --network "$NETWORK"
  --env-file "$ENV_FILE"
  --read-only
  --cap-drop ALL
  --security-opt no-new-privileges
  --tmpfs /tmp
  --tmpfs "/app/laravel-rust/storage/framework/sessions:uid=1000,gid=1000"
  --tmpfs "/app/laravel-rust/storage/mail:uid=1000,gid=1000"
  --tmpfs "/app/media:uid=1000,gid=1000"
)

in_app() { docker exec "$NAME-app" "$@"; }

# NOTE: reads every line. `grep -q` leaves at the first match, `docker logs` then dies of
# SIGPIPE, and pipefail turns a line that was found into a failure.
logged() { docker logs "$NAME-app" 2>&1 | grep -c -- "$1" > /dev/null; }

# NOTE: production answers plain HTTP with a redirect to HTTPS; the proxy in front says so.
page() { curl -sS --max-time 20 -H 'X-Forwarded-Proto: https' "$@"; }

wait_for() {
  local what="$1" seconds="$2"
  shift 2
  local deadline=$((SECONDS + seconds))
  until "$@" > /dev/null 2>&1; do
    if [ "$SECONDS" -ge "$deadline" ]; then
      fail "$what did not happen within ${seconds}s"
    fi
    sleep 1
  done
}

sidecar_pid() {
  in_app node -e '
    const fs = require("node:fs");
    const mine = fs.readdirSync("/proc").filter((name) => /^\d+$/.test(name)).find((pid) => {
      try {
        return fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("bootstrap/ssr/app.js");
      } catch {
        return false;
      }
    });
    if (mine === undefined) process.exit(1);
    console.log(mine);
  '
}

sidecar_answers() {
  in_app node -e 'fetch("http://127.0.0.1:13714/health").then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))'
}

say "Postgres and a stand-in for Django"
docker network create "$NETWORK" > /dev/null
docker run -d --name "$NAME-db" --network "$NETWORK" \
  -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=image_check postgres:16 > /dev/null
docker run -d --name "$NAME-upstream" --network "$NETWORK" --read-only "$IMAGE" node -e '
  require("node:http").createServer((request, response) => {
    response.writeHead(200, { "content-type": "text/plain" });
    response.end(`upstream saw ${request.method} ${request.url} for ${request.headers.host}`);
  }).listen(9000, "0.0.0.0");
' > /dev/null
wait_for "Postgres accepting connections" 60 \
  docker exec "$NAME-db" psql -U postgres -d image_check -c 'select 1'

say "Migrations, as a command of their own"
docker run --rm "${HARDENED[@]}" "$IMAGE" zagrajmy-rust migrate --force
docker run --rm "${HARDENED[@]}" "$IMAGE" zagrajmy-rust migrate --force
tables="$(docker exec "$NAME-db" psql -U postgres -d image_check -At \
  -c "select count(*) from information_schema.tables where table_name in ('rust_job', 'django_session', 'sphere')")"
[ "$tables" = 3 ] || fail "the migrations left $tables of rust_job, django_session and sphere"
# The baseline is the schema alone: a root sphere, so a page has something to render.
docker exec "$NAME-db" psql -U postgres -d image_check -q -v ON_ERROR_STOP=1 \
  -c "delete from django_site" \
  -c "insert into django_site (id, domain, name) values (1, 'localhost:$PORT', 'Image check')" \
  -c "insert into sphere (id, name, site_id, allow_facilitator_session_edit, logo, logo_original_name,
        encounters_policy, event_cover_buttons_at_bottom, visibility, parley_enabled,
        parley_events_enabled, parley_organizers_enabled, require_session_space)
      values (1, 'Image check', 1, true, '', '', 'everyone', false, 'public', false, false, false, false)"

say "The server and its sidecar in one container"
docker run -d --name "$NAME-app" "${HARDENED[@]}" \
  --health-interval 3s --health-start-period 5s --health-retries 3 \
  --stop-timeout "$GRACE_SECONDS" \
  -p "127.0.0.1:$PORT:8000" "$IMAGE" > /dev/null
[ "$(in_app id -u)" = 1000 ] || fail "the container runs as uid $(in_app id -u), not 1000"
if in_app touch /app/laravel-rust/probe 2> /dev/null; then
  fail "the root filesystem is writable"
fi
wait_for "the image's health check turning healthy" 90 \
  sh -c "[ \"\$(docker inspect -f '{{.State.Health.Status}}' $NAME-app)\" = healthy ]"

say "/healthz/"
health="$(curl -sS --max-time 10 "$ORIGIN/healthz/")"
[ "$health" = '{"status":"ok"}' ] || fail "/healthz/ answered: $health"

say "A page rendered on the server"
status="$(page -o "$ENV_FILE.html" -w '%{http_code}' "$ORIGIN/about/")"
[ "$status" = 200 ] || fail "/about/ answered $status"
grep -q 'data-server-rendered="true"' "$ENV_FILE.html" \
  || fail "/about/ came back without server-rendered markup"
say "Shared static file and hashed page assets"
check_asset() {
  local response
  response="$(page -o /dev/null -w '%{http_code} %{size_download} %{content_type}' "$ORIGIN$1")"
  [[ "$response" =~ ^200[[:space:]][1-9][0-9]*[[:space:]] && "$response" == *"$2"* ]] || fail "$1 returned $response"
}
check_asset /static/favicon.svg image/svg
for ext in js css; do
  asset="$(grep -oE "/build/assets/[[:alnum:]_.-]+[.]$ext" "$ENV_FILE.html" | sort -u | sed -n '1p')"
  [ -n "$asset" ] || fail "missing $ext URL"
  if [ "$ext" = js ]; then check_asset "$asset" javascript; else check_asset "$asset" text/css; fi
done
served="$(page -o /dev/null -D - "$ORIGIN/about/" | tr -d '\r' | grep -i '^x-served-by:')"
[ "$served" = 'x-served-by: rust' ] || fail "/about/ said: $served"

say "A request proxied to the upstream"
proxied="$(page -X POST -d '{}' "$ORIGIN/hooks/stripe/connect")"
[ "$proxied" = "upstream saw POST /hooks/stripe/connect for localhost:$PORT" ] \
  || fail "the upstream answered: $proxied"

say "A killed sidecar comes back"
before="$(sidecar_pid)"
# NOTE: the slim image has no `kill` binary.
in_app node -e 'process.kill(Number(process.argv[1]), "SIGKILL")' "$before"
wait_for "a new sidecar answering" 30 sidecar_answers
after="$(sidecar_pid)"
[ "$before" != "$after" ] || fail "the sidecar's pid did not change ($before)"
logged '"event":"container.sidecar_exited"' || fail "the restart was not logged"

say "SIGTERM"
started=$SECONDS
docker stop "$NAME-app" > /dev/null
took=$((SECONDS - started))
code="$(docker inspect -f '{{.State.ExitCode}}' "$NAME-app")"
[ "$code" = 0 ] || fail "the container exited $code on SIGTERM"
[ "$took" -lt "$GRACE_SECONDS" ] || fail "the stop took ${took}s: the grace period killed it"
logged '"logger":"wide_event"' || fail "no wide event on stdout"

printf '\nimage check passed: uid 1000, read-only root, migrated, healthy, SSR, proxy, sidecar restart, exit 0 on SIGTERM in %ss\n' "$took"
