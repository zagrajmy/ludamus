# Rust runtime operations

Use [the cutover runbook](../docs/DEPLOYMENT.md) for current readiness,
deployment and rollback. The fallback proxy remains available for controlled
migration. Unset DJANGO_UPSTREAM for a standalone server. Check webhook,
job and authentication ownership before removing the upstream.

## Open review findings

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

## Missing inside ported pages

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

The candidate freezes the shared schema at db_main.0214_delete_spheresubscription.
Apply every legacy migration through that revision on existing installations
before the switch. Preserve the corresponding history in the last legacy
revision. Keep all session and bookkeeping tables, including django_migrations
used by src/write.rs. No history rows are needed on a fresh Rust installation.

Run `zagrajmy-rust migrate --force` once per release. An empty database gets
the SQL baseline, followed by the Rust job, index and provisioning migrations.
On a populated database the baseline records itself without recreating tables.
The migration tests compare both paths with tests/fixtures/schema.sql and
schema.pg.sql. Add new forward migrations for changes after the freeze.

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
supported set has regression tests in the Rust suite.
Run `cargo test --locked --test rollout` in laravel-rust.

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
