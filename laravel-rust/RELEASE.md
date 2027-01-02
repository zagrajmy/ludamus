# Releasing the Rust rewrite

How production moves from Django to this server, sphere by sphere behind a
feature flag ([Rollout](#rollout)), and stays there: the end state has no
Django at all. Each item below was checked against the code on
branch `laravel-rust` (19 December 2026) and names the file or test that shows
it. Where something was not checked, it says so.

## End state

- This server serves every route the product keeps. `DJANGO_UPSTREAM` is
  unset, so nothing is proxied, and the `rust-backend` flag is deleted.
- It owns the database schema, its migrations and every background job.
- The Django admin is not ported. Admin work goes through the maintainer MCP
  endpoint (`/mcp/`, `src/mcp/`) and the console commands in
  `src/console.rs`.

## What must be true before the last stage

| # | Condition | State | Where it shows |
| --- | --- | --- | --- |
| 1 | Runs on Postgres 16, as production does. | Done. `Cargo.toml` enables `database-postgres`; CI's `gates` job runs every integration test on Postgres 16 (`TEST_POSTGRES_URL`) and the e2e matrix runs every spec on Postgres as well as SQLite. | `.github/workflows/laravel-rust.yml`, `tests/support/mod.rs` |
| 2 | Every page and action users reach has a Rust route. | Not done. Done for routes, not for what the pages hold. `PARITY.md` compares Django's resolver with `src/routes/web.rs` one route and method at a time: none is missing, and the routes not carried over are the Django admin, htmx partials the React pages replaced, and legacy redirects. That count is of routes, not of what each page does: behaviour is what the Playwright suite (row 11) and the code review of 19 December checked. The review found two features missing inside ported pages, both ported since: +N guests on the enroll page, and the board's tag filter and listing header image. A comparison of page contents with Django's templates and client scripts then found about 80 more differences, about 40 of them missing features; see [Missing inside ported pages](#missing-inside-ported-pages). What the review left open is listed under [Open review findings](#open-review-findings). | `PARITY.md`, `scripts/parity.mjs`, `src/routes/web.rs` |
| 3 | Every reaction Django runs after a write, and every periodic sweep, runs here. | Done. `PARITY.md` lists every sweep, DBOS workflow, `on_commit` hook and signal receiver of Django against `Job` and `Sweep`: none is missing. `rust_job` runs mail, announcement fan-out, offer expiry, chat membership and revocation, staff thread posts, Stripe refunds, promotional mail, fault reports, the Konwencik export and the sweeps in `Job::kind`. Encounter mails (with ICS), the shadowban signup notice, listing-changed notices, and the party-enrolled and seat-held notices run here; encounter mail bodies match Django's for 32 of 32 compared cases. A job that runs longer than its lease renews it, so a second worker does not run it again. | `src/jobs/`, `src/encounter_mail.rs`, `tests/jobs.rs` (`a_renewed_lease_…`) |
| 4 | Sign-in works without Django. | Done. WorkOS AuthKit login, callback, age question and logout, with Django's adoption of Auth0-era accounts; sessions in Django's `django_session`, signed with `SECRET_KEY`, with the pending signup and the AuthKit session id under Django's keys. Checked against a local fake of WorkOS, not against WorkOS. | `tests/auth_callback.rs` |
| 5 | Behind Cloudflare and the reverse proxy: right client IP, scheme and host. | Done. `CF-Connecting-IP` for the client; production trusts `X-Forwarded-Proto` and, as `USE_X_FORWARDED_HOST`, `X-Forwarded-Host`; a host outside `ALLOWED_HOSTS` gets 400. | `tests/production.rs` (`a_host_outside_allowed_hosts_…`) |
| 6 | Uploaded media in production storage. | Done. With `GS_BUCKET_NAME`, `GS_CREDENTIALS_JSON` and `GS_LOCATION` set, uploads go to the same bucket, object names (`GS_LOCATION/<name>`), content types and public URLs as django-storages, over the GCS JSON API. Checked against a local fake of that API, not against Google. | `src/gcs.rs`, `tests/media.rs` |
| 7 | A container image and a deploy workflow. | Partly done. `docker/rust.Dockerfile` builds one image that runs the server and the SSR sidecar under `scripts/container.mjs` as uid 1000 on a read-only root filesystem; `scripts/image-check.sh` runs it against Postgres (migrate, `/healthz/`, a server-rendered page, a proxied request, a killed sidecar coming back, SIGTERM to exit 0). CI's `image` job builds the Dockerfile and runs that check on every push, and passes. `deploy-rust-staging.yml` and `deploy-rust-production.yml` build, push and deploy to a Coolify app of their own. Not done: neither deploy workflow has ever run, and the Coolify apps do not exist ([Before the first deploy](#before-the-first-deploy)). | `.github/workflows/laravel-rust.yml` (`image`), `.github/workflows/deploy-rust-coolify.yml` |
| 8 | One wide log event per request, and errors reported. | Done, not yet seen against PostHog itself. One JSON `wide_event` line per request and a `job_event` per job run on stdout, in Django's `JsonFormatter` shape and field names; tokens in paths are named, never shown; 5xx are reported to PostHog. Records at INFO and above ship to PostHog Logs over OTLP, as Django's `log_shipping.py` does. Unlike Django, wide events are tail-sampled before they ship: errors, refusals, warnings, slow requests, staff, flagged people and money always go, the rest at `LOG_SAMPLE_RATE`. A full queue drops other records to keep an error, and the errors of a failed batch are sent again. Standard output keeps every event. Checked against a local receiver only. Other log lines keep the framework's JSON shape. | `src/wide_event.rs`, `src/log_shipping.rs`, `tests/log_shipping.rs`, `tests/server.rs` |
| 9 | Builds without the Django tree. | Not done. The image build still copies Django's client scripts and `locale/` (`vite.config.ts`, `scripts/catalog.mjs`). | `docker/rust.Dockerfile` |
| 10 | Wizard state survives more than one instance. | Not done. The framework's own session (wizard state, CSRF token) is in files on a volume, so one instance only, as Coolify runs today. | `docker/compose/rust.prod.yaml` (`sessions_volume`) |
| 11 | The Playwright suite passes against this server alone. | Done in CI. The `e2e` jobs run the whole suite against this server on SQLite and on Postgres 16, four shards each; all eight pass on the branch head. Playwright retries a failed test twice in CI, so a test that passes on a retry does not fail the job. | CI `e2e` jobs, `harness/e2e.ts` |
| 12 | Admin work has a home. | Done. `PARITY.md` lists each add, change, delete and list of Django's admin against a maintainer MCP tool: none is missing (permission groups and fields only sign-in writes are not carried over). Beside the tools for staff, superuser and active flags, team roles, notices, chat reports and statements of reasons, `records/` answers `list_*`, `create_*` and `update_*` for the models no page edits, and `deletes.rs` has `soft_delete`, `restore_deleted`, `preview_hard_delete` and `hard_delete`; a hard delete also removes the media files and chat rooms the rows leave behind. | `src/mcp/tools/`, `src/cascade.rs`, `tests/mcp.rs` |
| 13 | Every production setting is honoured or refused by name. | Done, with the mismatches listed under [Production settings](#production-settings). The server reads Django's env file and will not start on a setting it cannot honour, naming the variable, never its value. | `src/django_env.rs`, `tests/production.rs` |
| 14 | Cookies match Django's byte for byte. | Done for `sessionid`, `csrftoken`'s flags on `XSRF-TOKEN`, `django_language` and `ludamus.privacy` under production settings. The framework also sets its own `zagrajmy_session`. | `src/django_cookie.rs`, `tests/production.rs` |
| 15 | `/healthz/` answers as Django's does. | Done. `SELECT 1`, kept 5 s, `{"status":"ok"}` or 503 `{"status":"error"}`, `never_cache`, no HTTPS redirect, `ALLOWED_HOSTS` still applies. | `src/http/handlers/healthz.rs`, `tests/server.rs` |
| 16 | A stop does not lose work. | Done. On SIGTERM the request in flight is answered and the process exits 0; a job cut off mid-run is claimed again once its lease lapses. | `tests/server.rs`, `tests/jobs.rs` (`a_lapsed_claim_is_taken_again`) |
| 17 | Mail goes out. | Done. `EMAIL_URL` is read as django-environ's `email_url` reads it; production's `smtp+tls://…` (Resend over SMTP, `STARTTLS` required) sends through lettre with the same credentials. Every scheme Django accepts means the same here or stops the boot with the reason: `memorymail://`, unknown schemes, options Django ignores (`?tls=`, `?ssl=`, `?timeout=`), a user without a password, a `filemail://host/…` whose host Django drops. Unset, the default is `consolemail://`. A refused send stays in `rust_job` and retries. Differences: `smtp+ssl://` really uses TLS (Django's settings never read `EMAIL_USE_SSL`, so Django sends it in plain text), and an SMTP exchange times out after 30 s (Django sets none). | `src/mail_url.rs`, `tests/mail_transport.rs` |

### Open review findings

The code review of 19 December 2026 read the branch at `a46222c3a`. Every
finding rated high, and every other finding not listed here, is fixed and has
a test. Still open:

- **A page that waits on a job run by another process gets no answer**
  (`src/job_outcomes.rs`). It matters only with more than one process;
  Coolify runs one (row 10). Fix it with row 10.
- **A hung server-rendering sidecar delays each first visit by 5 s**, the
  framework's own timeout, before the browser renders the page instead. A
  sidecar that is down costs no wait. `tests/server.rs` covers both; that
  test needs port 13714 free, so it fails beside a running sidecar.
- **The OAuth code store runs `CREATE TABLE IF NOT EXISTS` on every token
  call.** Token calls are rare; it stays as it is.
- **Structure:** some business rules live in HTTP handler files that jobs,
  MCP tools and console commands import (seats and waitlist promotion have
  moved out, to `src/seats.rs` and `src/promotion.rs`). None is a known bug.
  They make the next bug more likely.

### Missing inside ported pages

On 19 December 2026 every Django template, form and client script was
compared with the React page and handler for the same address. The Playwright
suite did not catch these differences because no spec exercises them. Each
one is ported with a spec that passes on Django first. Still to port, by
area:

- **Organizer panel.** The copy page of a space leaves out the "Target
  Event" select when only one other event exists, as Django does, but no
  spec covers that case: the seed has no sphere with exactly two events.
- **Event page and enrollment.** Nothing is left to port. The enroll
  page's tally of seats and waiting places is hidden from assistive
  technology, as in Django, so `enroll-tally.auth.spec.ts` finds it by its
  `data-enroll-tally` attributes, not by role.
- **Public pages.** A 404 that a handler raises (a missing listing, a
  missing party) has the navbar and footer, but its `<title>` is the
  framework's "Not Found · Zagrajmy", not Django's "Page Not Found • 404 •
  sphere name": the framework puts its error title over the page's and offers
  no way to lift it. The 404 and 500 pages always tell the same joke.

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

The server adds `rust_notification_recent` to the shared `notification` table
for the navbar and history page. The baseline and its fixtures stay unchanged.
PostgreSQL builds this index concurrently so writes can continue. SQLite
still needs its database write lock, so schedule a quiet window there.

If a PostgreSQL build stops, wait for the migration process to exit and run
the following in the application schema.

```sql
SELECT indisready, indisvalid, pg_get_indexdef(indexrelid)
FROM pg_index
WHERE indexrelid = to_regclass('rust_notification_recent')
  AND indrelid = 'notification'::regclass;
```

With no row or both flags true, retry `zagrajmy-rust migrate --force`.
If either flag is false, confirm the index belongs to this migration, run
`DROP INDEX CONCURRENTLY rust_notification_recent` outside a transaction,
then retry. An interrupted migration can leave the index in place before
the migration is recorded. The retry accepts a completed index and refuses
to record an invalid one.

To undo this addition on either database, put `DROP INDEX rust_notification_recent`
in a new forward migration before rolling back the application.

What replaces them:

1. **Freeze.** In the rollout's last stage, Django's last migration on
   `main` is the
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
| `STRIPE_BILLING_WEBHOOK_SECRET` | Billing | Same |
| `STAFF_MAIL_WEBHOOK_SECRET`, `STRIPE_SECRET_KEY`, `STRIPE_CONNECT_WEBHOOK_SECRET` | Hooks, payments | Same |
| `PARLEY_*` | Chat agent | Same; the committed development key or secret refused outside development |
| `POSTHOG_API_KEY`, `POSTHOG_HOST`, `POSTHOG_ASSETS_HOST`, `IS_STAGING` | Analytics, fault reports, log shipping | Same; shipped wide events are sampled (row 8) |
| `ENABLE_CSP` | Enforcing CSP | Same |
| `SCHEDULER_MODE` | `dbos` in-process or external cron | Same: under `cron` the server runs no sweep, and cron runs each as `zagrajmy-rust <Django's command name>`; other values refused |
| `MEDIA_ROOT`, `MEDIA_URL`, `GS_*` | Disk or GCS | Same; `MEDIA_URL` other than `/media/` refused; bad `GS_CREDENTIALS_JSON` refused |
| `GIT_COMMIT_SHA` | `commit` in logs | Same |
| `CREDENTIALS_ENCRYPTION_KEY`, `DBOS_SYSTEM_DATABASE_URL`, `STATIC_ROOT`, `DJANGO_SETTINGS_MODULE`, `PYTHONPATH`, `DEBUG_TOOLBAR`, `IN_TESTS`, `ZEAL_RAISE` | Django only | Not read; named at boot |
| `DJANGO_UPSTREAM`, `DJANGO_UPSTREAM_TIMEOUT_MS`, `ROLLOUT_FORCE`, `ROLLOUT_DEFAULT`, `ROLLOUT_HOOKS`, `ROLLOUT_SWEEPS`, `ROLLOUT_POLL_SECONDS`, `POSTHOG_FEATURE_FLAGS_KEY` | Not read | The [rollout](#rollout). A value outside the listed ones, an upstream that is not `http(s)://host[:port]`, or `ROLLOUT_FORCE=django` without an upstream is refused |
| `RUN_MIGRATIONS` | Not read | `1`: the image's entry script migrates before it serves |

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
| `migrate --noinput` (prod-start, compose `migrations`) | `zagrajmy-rust migrate --force` (compose `migrations`; in Coolify's single container, `RUN_MIGRATIONS=1` runs it before the server starts) |
| `createcachetable` | Not needed: no database cache table |
| `downloadvendor`, `collectstatic` | Not needed: the image carries its built assets and Django's static files |
| `compilemessages` (image build) | `npm run build:ssr` builds the catalog from `django.po` |
| `gunicorn` | `zagrajmy-rust serve`; the image's command, `node scripts/container.mjs`, runs it with the SSR sidecar beside it |
| DBOS schedules (`expire_offers`, reminders, sweeps) | In-process sweeps in `src/jobs/`; under `SCHEDULER_MODE=cron`, `zagrajmy-rust expire_offers` and the rest by Django's names |
| `import_tags`, `monthly_active_recipients` | `zagrajmy-rust import_tags <file> [--force]`, `zagrajmy-rust monthly_active_recipients` |

## Rollout

Production does not switch in one step. The Rust server becomes the front
door: every request reaches it first, and it either answers or passes the
request on to Django (`DJANGO_UPSTREAM`), unchanged and unbuffered. Which of
the two answers is decided per request, per sphere, from a PostHog feature
flag. Both read and write the same database, the same `django_session` and
the same media store, so moving a sphere is a flag edit and moving it back is
another. Code: `src/rollout/`. Tests: `tests/rollout.rs`, the unit tests in
`src/rollout/mod.rs`, and `harness/specs/rollout-front-door.auth.spec.ts`.

### How a request is decided

First match wins. The backend and the rung that chose it are on every wide
event as `backend` and `rollout_reason`, and on every response as
`x-served-by` while `DJANGO_UPSTREAM` is set.

| # | Rule | Backend | `rollout_reason` |
| --- | --- | --- | --- |
| 1 | `DJANGO_UPSTREAM` unset | Rust | `force` |
| 2 | A path only this server has: `/healthz/`, `/up`, `/build/…`, `/rollout/` | Rust | `route` |
| 3 | A path only Django has: `/admin`, `/admin/…`, `/static/admin/…` | Django | `route` |
| 4 | `ROLLOUT_FORCE=django` or `rust`: the kill switch | as set | `force` |
| 5 | A caller with no person (next table) | per `ROLLOUT_HOOKS` | `route` |
| 6 | The maintainer's signed `rollout` cookie, set on `/rollout/` | as chosen | `cookie` |
| 7 | The `rust-backend` flag, evaluated for the request's sphere | on: Rust, off: Django | `flag` |
| 8 | No sphere for the host, no definition loaded yet, or a definition this server refuses | `ROLLOUT_DEFAULT` (unset: Django) | `default` |

Rules 2 and 3 are the never-proxied and always-proxied routes. Everything
else follows its sphere, static files and `/media/…` included: a page asks for
them on its own host, so the backend that rendered the page serves them.
`/build/…` exists only here and Django's pages never ask for it.

The flag is evaluated here, never over the network in a request. A background
tick polls PostHog's local-evaluation endpoint every `ROLLOUT_POLL_SECONDS`
(30) with `POSTHOG_FEATURE_FLAGS_KEY` and keeps the last good definition; a
failed poll or a refused definition changes nothing and logs a warning. The
entity is the sphere, with two properties: `sphere_host` (`council.zagrajmy.net`)
and `sphere_id`. Supported release conditions: `exact`, `is_not`, `icontains`
and `not_icontains` on those two, at 100 % (or no percentage). Anything else
(a partial percentage, variants, cohorts, regex, other properties, group
flags, experience continuity) refuses the whole definition, so a flag this
server would evaluate differently from PostHog never decides anything. The
supported set is compared with PostHog's Python SDK, offline:
`scripts/rollout_oracle.py --check` (19 definitions on 5 spheres, 8 refused).

The maintainer's page `/rollout/` (staff or superuser, English only) shows
what the current host would get and why, and sets or clears the cookie: host
only, `HttpOnly`, 7 days, signed with `SECRET_KEY`. It beats the flag and
loses to `ROLLOUT_FORCE`.

### Callers with no person

They have no sphere membership to decide by, and a retry must reach the same
code that took the first attempt, so each class has one owner whatever the
host's flag says. `ROLLOUT_HOOKS` is `django` (unset), `rust`, or the list of
classes Rust takes.

| Class | Paths | Who calls |
| --- | --- | --- |
| `stripe` | `/hooks/stripe/…` | Stripe's Connect and Billing webhooks |
| `mail` | every other `/hooks/…` (calendar replies, staff mail) | The posta mail Worker |
| `mcp` | `/mcp`, `/mcp/…`, `/.well-known/oauth-…` | Maintainer and organizer MCP clients, their OAuth pages |
| `parley` | `/parley/mentions/` | The chat Worker |

The chat a signed-in person opens (`/parley/bootstrap/` and the rest) follows
their sphere like any page.

### Sessions and CSRF across the two

- **Sign-in.** Both read `sessionid` from `django_session`, signed with
  `SECRET_KEY`, on `SESSION_COOKIE_DOMAIN`. A person signed in on a sphere
  Django serves is signed in on one Rust serves, and back
  (`rollout-front-door.auth.spec.ts`).
- **CSRF.** Each backend has its own token: Django's `csrftoken`, this
  server's `XSRF-TOKEN` with its `zagrajmy_session`. Neither checks the
  other's, and a proxied request passes through no check here. A form is
  posted to the host that rendered it, so the token and the checker match,
  except at the moment a sphere flips: a page opened before the flip posts
  once to the other backend and is refused (403), and a reload fixes it.
  Flip quiet spheres first and outside event hours.
- **Wizard state** (`zagrajmy_session`, files) is this server's alone; a
  proposal wizard in progress when a sphere moves back to Django starts
  again. A session is kept a year once a request came back with its cookie,
  and one day until then (`src/session_files.rs`), so requests without
  cookies do not fill the volume. Someone who loads one page and submits its
  form more than a day later, with no request between, is asked to try again.

### What a proxied request goes through

No framework session, no CSRF check, no body limit, no body read: the request
and the answer stream. `Host` and `X-Forwarded-Host` carry the public host
(Django's `ALLOWED_HOSTS` and sphere lookup see what they see today),
`CF-Connecting-IP` passes through for `get_client_ip`, `X-Forwarded-For` and
`X-Forwarded-Proto` are kept or filled in, hop-by-hop headers are dropped,
`Set-Cookie` and redirects come back untouched. Django down or unreachable
is a 502 here, and no answer within `DJANGO_UPSTREAM_TIMEOUT_MS` (60000) with
nothing sent is a 504; both write a wide event with `backend=django`. Known
limit: Django under WSGI reads a body by `Content-Length`, so a chunked
upload with no length reaches it empty. Browsers and the callers above send
a length.

### Background work

| Work | Stages a to d | Stage e |
| --- | --- | --- |
| Periodic sweeps (`expire_offers_sweep`, `announcement_fanout_sweep`, `listing_close_tick`, `encounter_invitee_purge_tick`, `parley_report_copy_forget_tick`, `case_mail_forget_tick`, `printables_reminders_tick`, `verification_reminders_tick`, `sphere_announcements_tick`, `konwencik_export_tick`) | Django's DBOS schedules. Here `ROLLOUT_SWEEPS` is unset, which means `django` while `DJANGO_UPSTREAM` is set: the sweep rows are removed from `rust_job` at boot. | Here: `ROLLOUT_SWEEPS=rust`, and Django gets `SCHEDULER_MODE=cron` in the same change |
| Jobs a request enqueues on Django (DBOS workflows and timers) | Django runs them | None left to enqueue |
| Jobs a request enqueues here (`rust_job`: mail, fan-out, refunds, chat membership) | This server, always | This server |
| Ticks of this process (`rust_job` runner, log shipping, session-file sweep, rollout poll) | This server | This server; the poll stops with the flag |

A job belongs to the backend that enqueued it and runs there to the end,
whichever backend serves the person afterwards: jobs carry ids into the
shared tables, not sessions. Two consequences while both run: an offer made
on a Rust sphere is still expired by Django's sweep, and a mail may come from
either backend's renderer (bodies match for the 32 compared cases, row 3).
Staging at stage a is the exception: it forces everything onto Rust, so it
sets `ROLLOUT_SWEEPS=rust` and Django's staging app `SCHEDULER_MODE=cron`.
Not checked: what Django's DBOS timers already armed (offer expiries) do once
its app runs under `SCHEDULER_MODE=cron`; this server's `expire_offers_sweep`
covers offers by their deadline either way.

### Before the first deploy

On a shared database, deploy Django through
`db_main.0214_delete_spheresubscription` before starting Rust. Verify
wildcard DNS, TLS and ingress for new sphere hosts and a shared session
cookie. Test the handoff from `/pricing/` to the
new subdomain’s event editor before routing public traffic to Rust.

Complete these steps once per environment, `staging` first and
`production-coolify` after verification:

1. **Coolify.** [Provision with Alchemy](../infra/coolify/README.md).
   It creates a separate Rust Docker Image app on port 8000 with persistent
   session storage. Verify GHCR credentials, the Docker image health check,
   restart policy `unless-stopped`, stop grace 30 s and one instance (row 10).
   With disk media, mount Django's existing media volume on `/app/media` too.
2. **Networking.** The two apps on one Coolify network, so this server
   reaches Django by its internal name: that URL is `DJANGO_UPSTREAM`
   (`http://<django-app-name>:8000`). Keep Django's public domains where
   they are until stage b.
3. **GitHub Environment variables:** `RUST_APP_UUID` (the new app's id),
   `DJANGO_UPSTREAM`; per stage `ROLLOUT_FORCE`, `ROLLOUT_DEFAULT`,
   `ROLLOUT_HOOKS`, `ROLLOUT_SWEEPS`. **Secret:**
   `POSTHOG_FEATURE_FLAGS_KEY`. Everything else is what Django's deploy
   already reads there (`.env.schema`).
4. **PostHog.** In each project: a feature flags secure API key (the
   secret above; the public `POSTHOG_API_KEY` cannot read definitions), and
   a boolean flag `rust-backend` with no release condition (off for
   everyone), person-based, no variants, no experience continuity.
5. **Package visibility.** The first run of the workflow creates the
   `-rust` package; give the Coolify host's pull token access to it.

`deploy-rust-staging.yml` and `deploy-rust-production.yml` are
`workflow_dispatch` only. They run the [Alchemy release stack](../infra/coolify/release.run.ts)
against `RUST_APP_UUID`. It validates settings with Varlock, builds
`docker/rust.Dockerfile`, pushes `ghcr.io/zagrajmy/ludamus-rust:sha-<sha>`,
syncs the runtime environment, pins the tag and waits for deployment and
Docker health. With `RUN_MIGRATIONS=1`, the container records the baseline
and creates `rust_job` before it serves. For rollback, dispatch with the
previous full SHA. This changes code, not the current environment settings
or database schema. Django has its own workflows.

### Stages

What to watch at every stage, in PostHog Logs (both backends ship there):

- This server's view of both: `event = "wide_event"` with
  `backend = "rust"` or `"django"`, grouped by `sphere_id` and `status`.
  A proxied request appears twice, here with `backend = "django"` and in
  Django's own event, so compare rates, not counts.
- `backend = "django" and status in (502, 504)`: the proxy could not reach
  Django or Django did not answer.
- `backend = "rust" and status >= 500`, and `rollout_reason`: a sphere
  that is `default` when it should be `flag` means the definition did not
  load; the log has `the rollout flag was not refreshed` with the reason.
- `job_event` with `outcome = "error"`, and `rust_job` rows not draining.

| Stage | Enter | Step back |
| --- | --- | --- |
| **a. Staging on Rust** | Run `deploy-rust-staging.yml` with `ROLLOUT_FORCE=rust`, `ROLLOUT_SWEEPS=rust`; Django's staging app `SCHEDULER_MODE=cron`. Move `test.zagrajmy.net` and its sphere hosts to the Rust app. Leave it a week of normal use. | Set `ROLLOUT_FORCE=django` in Coolify and restart the app (seconds), or move the domains back. Give sweeps back: `ROLLOUT_SWEEPS` unset, Django's `SCHEDULER_MODE=dbos`. |
| **b. Production at 0 %** | Run `deploy-rust-production.yml` with `ROLLOUT_FORCE` unset, `ROLLOUT_DEFAULT=django`, flag off. Check `/healthz/` on the app's own URL, then move the production domains (apex and every sphere host) from Django's app to the Rust app. Every answer now says `x-served-by: django`. Watch 502/504 and latency against the week before. | Move the domains back to Django's app. Django was never stopped. |
| **c. One sphere** | Staff first: on that sphere's host open `/rollout/`, choose Rust, use the sphere. Then add a release condition to the flag: `sphere_host` equals that host, 100 %. It takes effect within `ROLLOUT_POLL_SECONDS`. | Remove the condition (30 s). If PostHog is unreachable: `ROLLOUT_FORCE=django` and restart. |
| **d. More spheres** | Add hosts to the condition's value list, a few at a time; then `ROLLOUT_HOOKS` class by class (`mail`, `parley`, `mcp`, `stripe` last), each a deploy. | Remove hosts; put the class back. A hook retried by its sender after the switch back lands on Django. |
| **e. Everything, then no Django** | Flag on for all (a condition with no property at 100 %), `ROLLOUT_HOOKS=rust`. After a quiet week: one change sets `ROLLOUT_SWEEPS=rust` here and `SCHEDULER_MODE=cron` on Django. After another: freeze Django's migrations (Data and schema ownership), `ROLLOUT_FORCE=rust`, then unset `DJANGO_UPSTREAM`, stop Django's app, delete the flag and `POSTHOG_FEATURE_FLAGS_KEY`. | Until Django's app is deleted: start it, set `DJANGO_UPSTREAM` and `ROLLOUT_FORCE=django`, give the sweeps back. Jobs pending in `rust_job` still drain here. After a migration of this server's own changed a table Django reads, run the migration that undoes it first. |

Stepping back never needs a deploy of code: the flag for a sphere,
`ROLLOUT_FORCE` for everything, the domains for the front door itself. Data
written by either backend is in Django's tables and shape, so the other reads
it. `/admin/` stays on Django at every stage until its app is gone (rule 3).

### What was run, and what was not

Run, on SQLite and Postgres 16: the decision ladder, the proxy (headers,
cookies, redirects, a 6 MiB streamed upload, a streamed download, 502, 504),
sweeps ownership, the flag against PostHog's SDK, a poll outage, the cookie.
Run through Playwright with real Django behind the front door, on SQLite and
on Postgres: five suite specs forced to Django (27 tests) and
`rollout-front-door.auth.spec.ts` with one sphere on each backend (3 tests).
Run in Docker: `docker/rust.Dockerfile` built whole, then
`scripts/image-check.sh` on the image. The one difference from CI's build:
the two build stages were given the sandbox proxy's certificate so npm and
cargo could download; the runtime stage was the Dockerfile's, unchanged.

Not run: the CI jobs added with this (`front-door`, and `image`'s run
step), which were linted with actionlint and whose commands were run by
hand as above; either deploy workflow; anything against Coolify, PostHog or
Cloudflare; a real WorkOS round trip through the proxy; Stripe's or the
Workers' real calls through it; a sphere flip under real traffic.

## Dropped on purpose

- **The Django admin.** Its user-save hooks are kept where they matter:
  staff and active changes (`set_user_staff`, `set_user_active`, or
  `user:staff`) bring the staff case threads in step, and switching an
  account off takes back its chat passes.
- **Django's management commands** (`gates/cli`). Their periodic work is a
  sweep in `src/jobs/` or a console command (`PARITY.md`, Management commands).
- **`SERVE_ROUTES` and the shadow stage** of the earlier plan. The proxy
  to Django is back, for the rollout only: which backend answers is decided
  per sphere by the flag, not by a route list, and nothing is sent to both.
