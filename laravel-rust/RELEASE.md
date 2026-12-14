# Releasing the Rust rewrite

How production moves from Django to this server, and stays there: the end
state has no Django at all. Each item below was checked against the code on
branch `laravel-rust` (13 December 2026) and names the file or test that shows
it. Where something was not checked, it says so.

## End state

- This server serves every route the product keeps. There is no proxy to
  Django and no `SERVE_ROUTES` list.
- It owns the database schema, its migrations and every background job.
- The Django admin is not ported. Admin work goes through the maintainer MCP
  endpoint (`/mcp/`, `src/mcp/`) and the console commands in
  `src/console.rs`.

## What must be true before cut-over

| # | Condition | State | Where it shows |
| --- | --- | --- | --- |
| 1 | Runs on Postgres 16, as production does. | Done. `Cargo.toml` enables `database-postgres`; CI's `gates` job runs every integration test on Postgres 16 (`TEST_POSTGRES_URL`) and the e2e matrix runs every spec on Postgres as well as SQLite. | `.github/workflows/laravel-rust.yml`, `tests/support/mod.rs` |
| 2 | Every page and action users reach has a Rust route. | Not done. Not checked route by route against Django's URL list. Ported since the last check: encounter edit, the calendar-reply hook (`/hooks/calendar-replies`), listing edit, the discounts edit, sync, rules and export pages, session-field answers on the presenter's session edit. Known missing: a party leader seating members directly and holding a seat for one (Django's `announce_member_enrolled`, `hold_seat`). | `src/routes/web.rs` |
| 3 | Every reaction Django runs after a write, and every periodic sweep, runs here. | Not done. `rust_job` runs mail, announcement fan-out, offer expiry, chat membership and revocation, staff thread posts, Stripe refunds, promotional mail, fault reports and the sweeps in `Job::kind`. Encounter invite, update, uninvite, cancellation and full mails (with ICS), the shadowban signup notice and listing-changed notices run here; their mail bodies match Django's for 32 of 32 compared cases. Not ported: the Konwencik export run, party-enrolled and seat-held mails (row 2). Not re-checked against Django's DBOS schedule list. | `src/jobs.rs`, `src/encounter_mail.rs` |
| 4 | Sign-in works without Django. | Done. Auth0 login, callback and logout; sessions in Django's `django_session`, signed with `SECRET_KEY`. | `tests/auth0_callback.rs` |
| 5 | Behind Cloudflare and the reverse proxy: right client IP, scheme and host. | Done. `CF-Connecting-IP` for the client; production trusts `X-Forwarded-Proto` and, as `USE_X_FORWARDED_HOST`, `X-Forwarded-Host`; a host outside `ALLOWED_HOSTS` gets 400. | `tests/production.rs` (`a_host_outside_allowed_hosts_…`) |
| 6 | Uploaded media in production storage. | Done. With `GS_BUCKET_NAME`, `GS_CREDENTIALS_JSON` and `GS_LOCATION` set, uploads go to the same bucket, object names (`GS_LOCATION/<name>`), content types and public URLs as django-storages, over the GCS JSON API. Checked against a local fake of that API, not against Google. | `src/gcs.rs`, `tests/media.rs` |
| 7 | A container image and a deploy workflow. | Partly done. `docker/rust.Dockerfile` (multi-stage, cargo, non-root, healthcheck) and `docker/compose/rust.prod.yaml` (prod.yaml's services, same env files); CI builds the image without pushing it. No deploy workflow: Coolify still deploys Django's image. | `.github/workflows/laravel-rust.yml` (`image`) |
| 8 | One wide log event per request, and errors reported. | Partly done. One JSON `wide_event` line per request and a `job_event` per job run on stdout, in Django's `JsonFormatter` shape and field names; tokens in paths are named, never shown; 5xx are reported to PostHog. Not done: shipping logs to PostHog Logs over OTLP, as Django's `log_shipping.py` does; other log lines keep the framework's JSON shape. | `src/wide_event.rs`, `tests/server.rs` |
| 9 | Builds without the Django tree. | Not done. The image build still copies Django's client scripts and `locale/` (`vite.config.ts`, `scripts/catalog.mjs`). | `docker/rust.Dockerfile` |
| 10 | Wizard state survives more than one instance. | Not done. The framework's own session (wizard state, CSRF token) is in files on a volume, so one instance only, as Coolify runs today. | `docker/compose/rust.prod.yaml` (`sessions_volume`) |
| 11 | The Playwright suite passes against this server alone. | Not done. CI runs the whole suite on both databases; it still has intermittent failures (`enroll-states.auth.spec.ts`). | CI `e2e` jobs |
| 12 | Admin work has a home. | Partly done. MCP tools and `user:staff` cover staff, superuser and active flags, team roles, event restore, manual notifications, an account's age band, notice and chat-report decisions, deleting reported messages and statements of reasons. No tool yet for the admin's plain model edits (tickets, plans, payout accounts, external tools, enrollment configs). | `src/mcp/tools/admin.rs`, `src/console.rs` |
| 13 | Every production setting is honoured or refused by name. | Done, with the mismatches listed under [Production settings](#production-settings). The server reads Django's env file and will not start on a setting it cannot honour, naming the variable, never its value. | `src/django_env.rs`, `tests/production.rs` |
| 14 | Cookies match Django's byte for byte. | Done for `sessionid`, `csrftoken`'s flags on `XSRF-TOKEN`, `django_language` and `ludamus.privacy` under production settings. The framework also sets its own `zagrajmy_session`. | `src/django_cookie.rs`, `tests/production.rs` |
| 15 | `/healthz/` answers as Django's does. | Done. `SELECT 1`, kept 5 s, `{"status":"ok"}` or 503 `{"status":"error"}`, `never_cache`, no HTTPS redirect, `ALLOWED_HOSTS` still applies. | `src/http/handlers/healthz.rs`, `tests/server.rs` |
| 16 | A stop does not lose work. | Done. On SIGTERM the request in flight is answered and the process exits 0; a job cut off mid-run is claimed again once its lease lapses. | `tests/server.rs`, `tests/jobs.rs` (`a_lapsed_claim_is_taken_again`) |
| 17 | Mail goes out. | Done. `EMAIL_URL` is read as django-environ's `email_url` reads it; production's `smtp+tls://…` (Resend over SMTP, `STARTTLS` required) sends through lettre with the same credentials. Every scheme Django accepts means the same here or stops the boot with the reason: `memorymail://`, unknown schemes, options Django ignores (`?tls=`, `?ssl=`, `?timeout=`), a user without a password, a `filemail://host/…` whose host Django drops. Unset, the default is `consolemail://`. A refused send stays in `rust_job` and retries. Differences: `smtp+ssl://` really uses TLS (Django's settings never read `EMAIL_USE_SSL`, so Django sends it in plain text), and an SMTP exchange times out after 30 s (Django sets none). | `src/mail_url.rs`, `tests/mail_transport.rs` |

## Data and schema ownership

Today Django's migrations are still the source of truth, and this server reads
and writes Django's tables. It has migrations of its own
(`database/migrations/`, run by `zagrajmy-rust migrate --force`): the first is
a baseline, Django's schema as its migrations leave it on each database
(`database/schema/django-baseline.{sqlite,pgsql}.sql`), which builds an empty
database and only records itself on one Django built; the second makes
`rust_job`. The test fixtures (`tests/fixtures/schema.sql`,
`schema.pg.sql`) are still generated from Django
(`scripts/schema-fixture.mjs`, `scripts/schema-fixture-pg.sh`), and
`tests/schema.rs` fails when the baseline differs from them, so a Django
migration that lands before the freeze is copied into the baseline. The write
lock in `src/write.rs` touches `django_migrations`.

What replaces them:

1. **Freeze.** On cut-over day, Django's last migration on `main` is the
   baseline. No Django migration merges after that.
2. **Baseline.** Dump the production schema (Postgres, `pg_dump
   --schema-only`) at that migration and commit it under
   `laravel-rust/database/schema/` as the baseline. The test fixture is
   generated from the baseline from then on, not from a Django database.
   Done for the schema of today's `main` on both databases; the dump from
   production at the frozen migration is still to replace it.
3. **Migrations here.** Every later change is a numbered, reversible SQL
   migration in `laravel-rust/database/migrations/`, run by the framework's
   migrator (`migrate`), recorded in its own table. `rust_job` becomes the
   first migration instead of a boot-time `CREATE TABLE IF NOT EXISTS`.
   Done: `rust_job` is the migration after the baseline. The framework's
   migrations run only forward, so "reversible" means a later migration
   that undoes one, written before the change ships.
4. **`django_migrations` and Django's other bookkeeping tables**
   (`django_content_type`, `auth_permission`, `django_admin_log`) stay
   untouched until nothing reads them. Then one migration drops them, and
   `src/write.rs` takes its lock on a table of its own.
5. **`django_session`** stays as the session table, since signed-in people
   keep their sessions through the switch. Renaming it is a later migration
   with a code change in `src/django_session.rs`.

Steps 2 and 3 are done as far as they can be before the freeze; 1, 4 and 5 are not.

## Production settings

Django's variables (`.env.schema`), what Django does with each, and what this
server does. "Refused" means the server exits at boot naming the variable.

| Variable | Django | This server |
| --- | --- | --- |
| `ENV` | `production` turns on HTTPS, HSTS, secure cookies | Same; becomes `APP_ENV` |
| `SECRET_KEY` | Signs sessions | Same key for `django_session`; `APP_KEY` derived from it; required in production |
| `DEBUG` | Debug pages | Becomes `APP_DEBUG` |
| `ALLOWED_HOSTS` | Host check, `CSRF_TRUSTED_ORIGINS` | Host check (400), `.x` matches subdomains; CSRF is checked by token and `Sec-Fetch-Site`, not origins |
| `ROOT_DOMAIN`, `SESSION_COOKIE_DOMAIN` | Root sphere, cookie domain | Same |
| `SITE_ID` | Root site | Must be 1, else refused |
| `USE_POSTGRES`, `DB_*` | Postgres, or SQLite `DB_NAME` | Same; missing `DB_USER`, `DB_HOST`, `DB_NAME` or `DB_PASSWORD` refused |
| `EMAIL_URL` | Mail transport | Same, every scheme Django accepts (row 17); `memorymail://`, unknown schemes and options Django ignores refused |
| `DEFAULT_FROM_EMAIL`, `MAIL_POSTAL_ADDRESS` | Sender, footer | Same |
| `ENCOUNTER_REPLY_EMAIL`, `ENCOUNTER_REPLY_WEBHOOK_SECRET` | Reply address in invites, reply hook | Same; the reply address is signed with `SECRET_KEY`, as Django's (whose settings set no `SECRET_KEY_FALLBACKS`) |
| `STRIPE_BILLING_WEBHOOK_SECRET` | Billing | Not ported: refused when set |
| `STAFF_MAIL_WEBHOOK_SECRET`, `STRIPE_SECRET_KEY`, `STRIPE_CONNECT_WEBHOOK_SECRET` | Hooks, payments | Same |
| `PARLEY_*` | Chat agent | Same; the committed development key or secret refused outside development |
| `POSTHOG_API_KEY`, `POSTHOG_HOST`, `POSTHOG_ASSETS_HOST`, `IS_STAGING` | Analytics, fault reports, log shipping | Same, except log shipping (row 8) |
| `ENABLE_CSP` | Enforcing CSP | Same |
| `SCHEDULER_MODE` | `dbos` in-process or external cron | Same: under `cron` the server runs no sweep, and cron runs each as `zagrajmy-rust <Django's command name>`; other values refused |
| `MEDIA_ROOT`, `MEDIA_URL`, `GS_*` | Disk or GCS | Same; `MEDIA_URL` other than `/media/` refused; bad `GS_CREDENTIALS_JSON` refused |
| `GIT_COMMIT_SHA` | `commit` in logs | Same |
| `CREDENTIALS_ENCRYPTION_KEY`, `DBOS_SYSTEM_DATABASE_URL`, `STATIC_ROOT`, `DJANGO_SETTINGS_MODULE`, `PYTHONPATH`, `DEBUG_TOOLBAR`, `IN_TESTS`, `ZEAL_RAISE` | Django only | Not read; named at boot |

Fixed in code as Django fixes them in `settings.py`: time zone Europe/Warsaw,
languages `pl` and `en`, a 5 MiB form body (413 here, 400 in Django),
session cookie 30 days, CSRF cookie 31449600 s and `HttpOnly` (the React
client reads the token from the page props, not the cookie), language cookie
1 year. Not matched: `X-Forwarded-Port`, an upload limit of 16 MB and 20
files where Django allows 100.

## Operational commands

What Django's deploy, mise tasks, docs and workflows run with `manage.py`,
and the equivalent here:

| Django | Here |
| --- | --- |
| `migrate --noinput` (prod-start, compose `migrations`) | `zagrajmy-rust migrate --force` (image default command, compose `migrations`) |
| `createcachetable` | Not needed: no database cache table |
| `downloadvendor`, `collectstatic` | Not needed: the image carries its built assets and Django's static files |
| `compilemessages` (image build) | `npm run build:ssr` builds the catalog from `django.po` |
| `gunicorn` | `zagrajmy-rust serve` |
| DBOS schedules (`expire_offers`, reminders, sweeps) | In-process sweeps in `src/jobs.rs`; under `SCHEDULER_MODE=cron`, `zagrajmy-rust expire_offers` and the rest by Django's names |
| `import_tags`, `monthly_active_recipients` | `zagrajmy-rust import_tags <file> [--force]`, `zagrajmy-rust monthly_active_recipients` |

## Cut-over

1. **Ready.** Every "Not done" row above is done, and staging
   (`test.zagrajmy.net`) has run on this server alone, on Postgres, for a
   week of normal use with no error Django did not also produce.
2. **Freeze.** Merge no Django migration from here on. Announce a
   maintenance window.
3. **Baseline.** Stop Django's web container (its DBOS worker runs inside
   it), so no job or sweep runs twice. Take a full `pg_dump` and a listing of
   the media bucket. Check that `django_migrations`' last row is the one the
   committed baseline names.
4. **Migrate.** With the same `.env.production` and `.env.local`:
   `docker compose -f docker/compose/rust.prod.yaml run --rm migrations`.
   It records the baseline and creates `rust_job`; nothing in Django's
   tables changes.
5. **Switch.** Start `web` and `ssr`
   (`docker compose -f docker/compose/rust.prod.yaml up -d web ssr`), wait
   for the healthcheck, then point the proxy at it for every sphere host.
6. **Check.** Sign in, an event page, an enrolment, a panel edit, an upload
   landing in the bucket, `/parley/bootstrap/`, a mail, `rust_job` draining,
   and `wide_event` lines in the logs.
7. Keep Django's containers stopped, not deleted, for the rollback window.

## Rollback

Stop `web` and `ssr`, point the proxy back at Django and start Django's web
container. Then:

- **Before any migration of this server's own ran:** point the routers back
  at Django and start Django and its DBOS worker. Jobs left pending in
  `rust_job` are not run by Django: list them, and send their mails or
  pushes by hand or drop them.
- **After a migration here changed a table Django reads:** run the migration
  that undoes it (written and tested with it, since the framework's
  migrations only run forward) first, then switch back as above. A migration that
  cannot be reversed without losing data is not allowed inside the rollback
  window.
- **Data written by this server** is in Django's tables and shape, so Django
  reads it after a switch back. Rows Django never writes (`rust_job`) are
  ignored by it.
- The rollback window ends when Django's containers are deleted; after that
  the way back is restoring the backup from step 3.

## Dropped on purpose

- **The Django admin.** Its user-save hooks are kept where they matter:
  staff and active changes (`set_user_staff`, `set_user_active`, or
  `user:staff`) bring the staff case threads in step, and switching an
  account off takes back its chat passes.
- **Django's management commands** (`gates/cli`). Their periodic work is a
  sweep in `src/jobs.rs`; the ones not yet there are listed in row 3.
- **`SERVE_ROUTES`, the proxy to Django, and the shadow stage** of the
  earlier plan: with no Django to fall back to, they have no job.
