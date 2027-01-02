# Deployment Guide

## 1. Local Development (No Docker)

**Prerequisites:** [mise](https://mise.jdx.dev/) installed.

```bash
# 1. Optional: drop personal overrides into .env.local (gitignored).
#    The committed .env carries dev defaults that work out of the box.
cp .env.docker .env.local  # only if you want to start from the docker baseline

# 2. Install toolchain (Python, Node, Poetry; versions pinned in mise.toml)
#    Re-run after version bumps in mise.toml
mise install

# 3. Install Python dependencies
#    Re-run after pulling to sync lockfile changes
mise exec -- poetry install

# 4. Run database migrations (if any new ones)
mise run dj migrate

# 5. Start dev server (Django + Tailwind watch on :8000)
mise run start
```

Uses SQLite by default (`USE_POSTGRES=false`). Set `DB_NAME` to a file path
(e.g. `db.sqlite3`). No PostgreSQL needed.

## 2. Local Docker Development

**Prerequisites:** Docker, mise (for the `dc` task wrapper).

```bash
# 1. Copy the Docker baseline into .env and fill in values
#    Important: set DB_HOST=db (the compose service name)
cp .env.docker .env.local

# 2. Build and start all services
mise run dc local up --build
```

**What happens automatically:**

- Builds the `dev` stage from `docker/Dockerfile`
- Mounts `src/` for live reload during development
- On startup runs: `migrate`, `createcachetable`, `downloadvendor`, then
  starts the dev server
- PostgreSQL 16 runs in a separate container with health checks
- Web is accessible at `http://localhost:8000`

**Source files:** `docker/compose/local.yaml`, `docker/Dockerfile` (target: `dev`)

## 3. Production Docker — New VPS

**Prerequisites:** Docker, Docker Compose, a reverse proxy (nginx/Caddy) for
HTTPS termination.

```bash
# 1. Create a dedicated user for the deployment
sudo useradd -m -s /bin/bash ludamus
sudo usermod -aG docker ludamus
sudo su - ludamus

# 2. Clone the repository
git clone <repo-url> && cd ludamus

# 3. Override the committed .env baseline with production values
#    Use .env.docker as a starting point, then set:
#    ENV=production, DEBUG=false, a real SECRET_KEY,
#    ALLOWED_HOSTS, WorkOS credentials, DB credentials, etc.
cp .env.docker .env.local
# Edit .env.local with production values (gitignored, layered on top of .env)

# 4. Create host directories for bind mounts
mkdir -p ~/ludamus/{postgres_data,static,media}

# 5. Set bind mount paths in .env.local
#    POSTGRES_DATA_PATH=/home/ludamus/ludamus/postgres_data
#    STATIC_DATA_PATH=/home/ludamus/ludamus/static
#    MEDIA_DATA_PATH=/home/ludamus/ludamus/media

# 6. Build and start production services
docker compose --env-file .env.local -f docker/compose/prod.yaml up -d --build
```

**Startup order** (enforced by `depends_on` with health checks):

1. `db` — PostgreSQL 16 starts, health check passes
2. `migrations` — runs `django-admin migrate` and `createcachetable`
3. `collectstatic` — runs `downloadvendor` and `collectstatic --noinput --clear`
4. `web` — Gunicorn (4 workers, 2 threads) listening on `127.0.0.1:8000`

**Reverse proxy required:** The web service binds to `127.0.0.1:8000` (not
publicly accessible). Place nginx or Caddy in front to handle HTTPS. Django is
pre-configured for production with:

- `SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")`
- `USE_X_FORWARDED_HOST = True`
- `USE_X_FORWARDED_PORT = True`

**Cloudflare in front (production):** DNS for the production domain is on
Cloudflare with the web records proxied (orange cloud). Cloudflare absorbs
volumetric DDoS, runs the managed WAF ruleset, and rate-limits abusive
paths; the Coolify box behind it only sees Cloudflare traffic. Settings that
must hold:

- SSL/TLS mode **Full (strict)** — anything else loops with
  `SECURE_SSL_REDIRECT`.
- Origin locked to [Cloudflare's IP ranges](https://www.cloudflare.com/ips/)
  so nobody can bypass the proxy by hitting the VPS address. Done in Traefik,
  not the host firewall, because the same Coolify box serves other domains
  that are not on Cloudflare (see below).
- Mail records (MX, SPF, DKIM) stay DNS-only; Cloudflare does not proxy mail.

The origin lock is a Traefik `ipAllowList` middleware scoped to this app's
routers. Coolify: Servers → the server → Proxy → Dynamic Configurations →
add `cloudflare.yaml`:

```yaml
http:
  middlewares:
    cloudflare-only:
      ipAllowList:
        sourceRange:
          - <every range from https://www.cloudflare.com/ips-v4>
          - <every range from https://www.cloudflare.com/ips-v6>
```

Both lists in full, one CIDR per line. A partial list is the same as a wrong
one: every visitor routed through an edge you left out gets a 403.

Then in the ludamus application → Advanced → Container Labels, prepend the
middleware on every `https-N` router whose `Host` rule is a Cloudflare-proxied
domain (Coolify emits one `http-N`/`https-N` pair per FQDN):

```text
traefik.http.routers.https-0-<uuid>.middlewares=cloudflare-only@file,gzip
```

Leave `http-N` routers alone (they only redirect to HTTPS) and leave any
router for a non-proxied domain alone, or it 403s for everyone. Redeploy.
Verify from outside the box:

```bash
curl -sI https://<domain>/healthz/                                     # 200
curl -sk -o /dev/null -w '%{http_code}\n' \
  --resolve <domain>:443:<vps-ip> https://<domain>/                    # 403
```

A stale range list fails closed (visitors from a new Cloudflare edge get
403), so refresh the YAML when Cloudflare announces a change. Let's Encrypt
HTTP-01 renewals still work: the challenge arrives through Cloudflare.
Uptime monitors must use the domain, not the VPS address.

Because of this, every request at the app arrives from a Cloudflare address:
`REMOTE_ADDR` and the rightmost `X-Forwarded-For` entry name Cloudflare, not
the visitor. The real client IP is the `CF-Connecting-IP` header, which
Cloudflare sets and, given the origin lockdown, nobody else can. All
IP-keyed logic (throttles, RSVP dedupe) goes through `get_client_ip` in
`gates/web/django/helpers.py`, which prefers that header and falls back to
rightmost `X-Forwarded-For` then `REMOTE_ADDR` for local and non-Cloudflare
setups. Never read those two directly. If the origin lockdown is ever
removed, `CF-Connecting-IP` becomes client-supplied and this helper must
change first.

**Bind mount paths:** `POSTGRES_DATA_PATH`, `STATIC_DATA_PATH`, and
`MEDIA_DATA_PATH` in `.env` control where Docker volumes are stored on the
host. They default to `/var/lib/ludamus/` in `docker/compose/prod.yaml` but
should be set to the dedicated user's home directory as shown above.

**Source files:** `docker/compose/prod.yaml`, `docker/Dockerfile` (target: `prod`)

## 4. Upgrading Existing Production

```bash
git pull

# Rebuild and restart — migrations and collectstatic run automatically
docker compose --env-file .env.local -f docker/compose/prod.yaml up -d --build
```

Migrations run automatically via the `migrations` service. Static files are
re-collected via the `collectstatic` service.

If only env vars changed (no code changes):

```bash
docker compose --env-file .env.local -f docker/compose/prod.yaml up -d
```

## 5. Environment Variables Reference

Django variables are read in `src/ludamus/edges/settings.py`.
Docker Compose variables are read in `docker/compose/prod.yaml`.

Scopes: **L** = local, **D** = docker local, **P** = prod.

**Core** (all scopes):

- `ENV` — `local` or `production` *(required)* — L D P
- `SECRET_KEY` — Django secret key — L D P
- `DEBUG` — enable debug mode, default `false` — L D P
- `DJANGO_SETTINGS_MODULE` — settings path *(required)* — L D P

**Domain** (prod only):

- `ALLOWED_HOSTS` — comma-separated, default `localhost` — P
- `ROOT_DOMAIN` — root domain for the site — P
- `SESSION_COOKIE_DOMAIN` — cookie domain — P

Organizers can create a sphere from `/pricing/`. Before deployment, reserve
infrastructure hostnames and verify wildcard DNS, TLS and ingress for
`*.ROOT_DOMAIN`. Include subdomains in `ALLOWED_HOSTS` and share the session
cookie across them. Check that the organizer stays signed in when setup
opens the event editor on a new subdomain.

**Database:**

- `USE_POSTGRES` — default `false` — L(opt) D P
- `DB_NAME` — database name or SQLite file path — L D P
- `DB_USER` — PostgreSQL user — L(pg) D P
- `DB_PASSWORD` — PostgreSQL password — L(pg) D P
- `DB_HOST` — PostgreSQL host (`db` in Docker) — L(pg) D P
- `DB_PORT` — PostgreSQL port — L(pg) D P

**WorkOS AuthKit** (all scopes):

- `WORKOS_CLIENT_ID` — environment client ID (GitHub variable) — L D P
- `WORKOS_API_KEY` — environment API key (GitHub secret) — L D P

**Static/Media files:**

- `GIT_COMMIT_SHA` — cache busting, default `unknown` — P(auto)
- `STATIC_ROOT` — collected static path — P(opt)
- `MEDIA_ROOT` — uploaded media path (used when GCS is not configured) — P(opt)
- `MEDIA_URL` — public base URL for filesystem-backed media; default `/media/`
  — L(opt) D(opt) P(opt)

Production Django never serves filesystem media. For a root-relative
`MEDIA_URL`, the reverse proxy must map that prefix directly to the host's
`MEDIA_DATA_PATH` mounted at `MEDIA_ROOT`; sending it to the web container
returns 404. An absolute URL can point a development copy at a public media
mirror without storage credentials. New local uploads are not synchronized to
that mirror.

**Media storage — Google Cloud Storage** (optional, any scope):

Set all three to switch user-uploaded media to GCS. If any is missing the
app uses `FileSystemStorage` (`MEDIA_ROOT`). Works in any scope — set them
locally to test the GCS path without deploying.

- `GS_BUCKET_NAME` — bucket name — L(opt) D(opt) P(opt)
- `GS_CREDENTIALS_JSON` — service-account key JSON contents — L(opt) D(opt) P(opt)
- `GS_LOCATION` — path prefix inside the bucket — L(opt) D(opt) P(opt)

Bucket setup: enable uniform bucket-level access; grant
`roles/storage.objectViewer` to `allUsers` for public read of header images.

One-time migration of existing media to GCS:

```bash
gsutil -m rsync -r /var/lib/ludamus/media gs://<bucket>/<location>
```

Ticketing (membership lookups) is configured per event in the organizer panel —
a sphere Connection holds the API token, the event's Integration holds the base
URL — not through environment variables.

**PostHog analytics — Prologue** (optional, any scope):

- `POSTHOG_API_KEY` — public project key; analytics and the consent banner
  are entirely disabled when unset — L(opt) D(opt) P(opt)
- `POSTHOG_HOST` — ingestion host, default `https://eu.i.posthog.com`;
  point it at a first-party reverse proxy when one exists — L(opt) D(opt) P(opt)

**Docker Compose** (prod only, from `prod.yaml`):

- `WEB_PORT` — host port for web service, default `8000` — P(opt)
- `POSTGRES_DATA_PATH` — default `/var/lib/ludamus/postgres_data` — P
- `STATIC_DATA_PATH` — default `/var/lib/ludamus/static` — P
- `MEDIA_DATA_PATH` — default `/var/lib/ludamus/media` — P

**Other:**

- `MAIL_POSTAL_ADDRESS` — sender's postal address in the footer of opt-in
  emails (sphere announcements); a startup warning flags it missing in
  production — L(opt) D(opt) P

## 6. Useful Commands Reference

```bash
# Docker Compose (via mise wrapper)
mise run dc local up          # Start local Docker dev
mise run dc local down        # Stop local Docker dev
mise run dc prod up --build   # Start/rebuild production
mise run dc prod down         # Stop production

# Local development
mise run start                # Django dev server + Tailwind watch (:8000)
mise run test:py              # Run all tests
mise run check                # Format + lint (black, ruff, mypy, pylint, etc.)
mise run dj <command>         # Run any django-admin command
mise run build-frontend       # Build production CSS + JS

# Inside production container
mise run gunicorn             # Gunicorn (4 workers, 2 threads, :8000)
```

## 7. Staging (test.zagrajmy.net)

Staging holds one PR at a time. Putting a PR there takes the `staging` label
off every other PR.

- Label a same-repo, non-draft PR `staging`. Each push to it redeploys; a push
  that lands mid-deploy cancels the older run, and a run that finds the PR
  moved on or merged says "Staging deploy skipped" in its job summary.
- Or dispatch by hand, label not needed:

  ```bash
  # the PR's current head
  gh workflow run deploy-staging.yml --ref main -f pr_number=123
  # any commit
  gh workflow run deploy-staging.yml --ref main -f sha=<commit>
  ```

  With `pr_number`, the run fails for a `sha` that is not the PR head and for
  fork, closed or draft PRs. With only `sha`, drafts deploy, but forks fail,
  and so does a commit on several open PRs until you pass `pr_number`.

Logic: `scripts/github-staging.mts`, tested by `mise run test:staging-script`.

## 8. Moving users from Auth0 to WorkOS

A one-time cutover. The code links old accounts itself, so the steps are
data and dashboard work:

1. **WorkOS dashboard (production environment):** enable AuthKit with the
   same sign-in methods Auth0 offered (email + password, Google,
   Facebook). Add the redirect URI
   `https://<ROOT_DOMAIN>/crowd/auth/do/login/callback` and the sign-out
   redirect `https://<ROOT_DOMAIN>/crowd/auth/do/logout/redirect`.
2. **Import users:** `npx workos migrations export auth0 --domain ...`
   followed by `import-package`. The export sets each WorkOS user's
   `external_id` to the Auth0 `user_id`, which is how the first WorkOS
   login finds the old `auth0|<user_id>` account. To keep passwords
   working, ask Auth0 support for the bcrypt hash export (it can take a
   week) and `merge-passwords` it into the package before importing.
   Without the hashes, password users reset their password once.
3. **Configure the deploy:** set the `WORKOS_CLIENT_ID` variable and the
   `WORKOS_API_KEY` secret in each GitHub Environment, then drop the
   `AUTH0_*` ones.
4. **Deploy.** On each person's first WorkOS login, their account is
   renamed from `auth0|…` to `workos|<id>`. Anyone the import missed is
   matched by a verified email, but only to an account still on an
   `auth0|` username.
5. After a quiet period, delete the Auth0 tenant.

Existing Django sessions survive the deploy. Logging out of a session
from before WorkOS skips the AuthKit sign-out, since there is none to end.
