# Releasing the Rust rewrite

How production moves from Django to this server, and stays there: the end
state has no Django at all. Each item below was checked against the code on
branch `lr2-work` (13 December 2026) and names the file that shows it. Where
something was not checked, it says so.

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
| 1 | Runs on Postgres 16, as production does. | Not done. `Cargo.toml` enables `database-sqlite` only, and `src/` holds 66 SQLite-only calls (`strftime(`, `json_each(`, `json_extract(`, `group_concat(`). Another worktree is porting to Postgres; that work is not on this branch. | `Cargo.toml`, `src/**/*.rs` |
| 2 | Every page and action users reach has a Rust route. | Not checked as a whole. Ported in this round: event bans, party join by link, encounter delete. Known missing: encounter edit (`/encounters/<pk>/edit/`), the calendar-reply hook (`/hooks/calendar-replies`), the discounts edit, sync, rules and export pages, session-field answers on the presenter's session edit. A route-by-route comparison against Django's URL list is still to be done. | `src/routes/web.rs` |
| 3 | Every reaction Django runs after a write, and every periodic sweep, runs here. | Partly done. A jobs table (`rust_job`) is written in the write's transaction and drained by an in-process worker. Event announcements to subscribers (with the unsubscribe page), email-verification reminders, the email-change mails and PostHog fault reports (from a 5xx, not log shipping) run here. Not ported: the Konwencik export run, encounter invite and cancellation mails (with ICS), the shadowban signup notice, party-enrolled and seat-held mails, listing-changed notices. | `src/jobs.rs` |
| 4 | Sign-in works without Django. | Done for Auth0: login, callback with ID token verification, logout. Sessions are read from and written to Django's `django_session` table, signed with `DJANGO_SECRET_KEY`, so existing sessions survive the switch. | `src/auth0.rs`, `src/id_token.rs`, `src/django_session.rs` |
| 5 | Behind Cloudflare and the reverse proxy: right client IP, right scheme. | Done. `client_ip` reads `CF-Connecting-IP`; production trusts `X-Forwarded-Proto`. | `src/http/context.rs`, `src/app.rs` |
| 6 | Uploaded media in production storage. | Not done. Uploads are read and written under `MEDIA_ROOT` on local disk; production keeps media in a GCS bucket. | `src/uploads.rs`, `src/http/handlers/media.rs` |
| 7 | A container image and a deploy workflow. | Not done. There is no Dockerfile for this server. `.github/workflows/laravel-rust.yml` lints, tests and builds it; it does not build an image or deploy. | `.github/workflows/laravel-rust.yml` |
| 8 | One wide log event per request, and errors reported. | Not done. Handlers log single events with `tracing`; there is no per-request wide event and no exception reporting to PostHog. | `src/http/middleware/` |
| 9 | Builds without the Django tree. | Not done. `vite.config.ts` imports the chat, combobox and cover designer from `../src/ludamus/client/src` and icons from its `node_modules`; `scripts/catalog.mjs` reads the Polish catalog from `../src/ludamus/locale/pl/LC_MESSAGES/django.po`. | `vite.config.ts`, `scripts/catalog.mjs` |
| 10 | Wizard state survives more than one instance. | Not checked on this branch. The e2e harness sets `SESSION_DRIVER` because the proposal wizard's state outgrows cookie sessions. | `experiment/evals/harness/servers.ts` |
| 11 | The Playwright suite passes against this server alone. | Not done. In this round `panel.spec.ts` passed 57 of 57. The whole suite has not been run against this branch. | `tests/e2e/tests` |
| 12 | Admin work has a home. | Partly done. Maintainer MCP tools set staff, superuser and active flags, sphere team roles, restore a deleted event and send a notification by hand (`user:staff` calls the same code). No tool yet: an account's age band, statements of reasons outside a report, and plain edits of the models the admin listed (tickets, plans, payout accounts, external tools, enrollment configs). | `src/admin.rs`, `src/mcp/tools/admin.rs`, `src/console.rs` |
| 13 | Mail leaves through the transport production names. | Done. `EMAIL_URL` is read as django-environ's `email_url` reads it, and production's `smtp+tls://…` (Resend over SMTP, `STARTTLS` required) sends through lettre with the same credentials. Every scheme Django accepts (`smtp`, `smtps`, `smtp+tls`, `smtp+ssl`, `filemail`, `consolemail`, `dummymail`, `memorymail`) means the same here or stops the boot with the reason: `memorymail://`, unknown schemes (`submission://` too), options Django ignores (`?tls=`, `?ssl=`, `?timeout=`), a user without a password, a `filemail://host/…` whose host Django drops. `filemail:///dir` is relative to the working directory as in Django. Unset, the default is `consolemail://`. The sender is `DEFAULT_FROM_EMAIL`. A refused send stays in `rust_job` and retries. Differences: `smtp+ssl://` really uses TLS (Django's settings never read `EMAIL_USE_SSL`, so Django sends it in plain text), and an SMTP exchange times out after 30 s (Django sets no timeout). | `src/mail_url.rs`, `tests/mail_transport.rs` |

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

## Cut-over

1. All "Not done" rows above are done, and staging (`test.zagrajmy.net`)
   has run on this server alone, on Postgres, for a week of normal use with
   no error Django did not also produce.
2. Announce a maintenance window. Stop Django's web and its DBOS worker, so
   no job or sweep runs twice.
3. Back up the production database (full dump) and the media bucket listing.
4. Record the baseline schema; run this server's migrations (the first is
   `rust_job`).
5. Point the proxy's routers for every sphere hostname at this server.
6. Smoke check: sign in, an event page, an enrolment, a panel edit, a chat
   pass (`/parley/bootstrap/`), a mail arriving, the job worker draining
   `rust_job`.
7. Leave Django's containers stopped, not deleted, for the rollback window.

## Rollback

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
