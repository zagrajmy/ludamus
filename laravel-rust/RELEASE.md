# Releasing the Rust rewrite

How the Rust server goes from a benchmark slice to serving production
traffic beside Django, a little at a time, with Django as the fallback at
every step. This is a proposal; nothing here is built yet except where it says
so.

## Decision: route at two levels, no feature flag in the database

The question was a flag per sphere or routing. The answer is both, at
different layers, and neither needs a Django migration.

1. **Which spheres: the proxy decides, by hostname.** Traefik (Coolify's
   proxy) already has one router per hostname. The Rust service gets its own
   routers for the hostnames it should see. A sphere is moved by adding its
   hostname to the Rust service and moved back by removing it. Django is not
   involved and does not need to know.
2. **Which pages: the Rust server decides, by route.** For a request it
   receives, Rust serves the route if it is in its `SERVE_ROUTES` list and
   proxies everything else to Django over the internal network, streaming.
   So a sphere on Rust is never missing a page: what Rust has not ported, or
   has switched off, is Django's page.

Why not a boolean on `Sphere` read by Django: Django would have to proxy to
Rust, every proxied request would hold one of its eight gunicorn threads, and
the faster server would be capped by the slower one. Why not path rules in
Traefik alone: the rules would live in Coolify labels, cannot tell an
anonymous visitor from an organiser, and give a 404 instead of Django's page
when Rust lacks a route.

`SERVE_ROUTES` and the hostname list are environment and proxy
configuration. Changing either takes seconds and no deploy of Django. If the
list of spheres should later be editable by staff, a field on `Sphere` can
replace the hostname routers then; start without it.

## What has to exist first

These are blockers found by reading the production setup against the slice.
None is done.

| # | Gap | Why it blocks |
| --- | --- | --- |
| 1 | **Postgres.** The slice is built with `database-sqlite` only and its SQL uses SQLite forms (`strftime(` 14 times, `= 1` on booleans 14 times, `group_concat`, `json_extract`, `BEGIN IMMEDIATE`). Production is Postgres 16. | Nothing can be served. The framework has a `database-postgres` feature. The Rust tests and the Playwright suite must both pass on Postgres. |
| 2 | **Proxy to Django** for routes outside `SERVE_ROUTES` (today: 404). | The two-level routing above. |
| 3 | **Behind a proxy.** The slice reads the raw `Host` header, builds `http://` origins and never reads `CF-Connecting-IP`. | Wrong links, wrong sphere, wrong client IP for rate limits. |
| 4 | **Django's CSRF scheme.** The slice checks its own session token. A page rendered by one server posts to the other while the route list is partial. | Forms break across the boundary. Rust must issue and accept Django's `csrftoken` (masked token against the cookie secret). |
| 5 | **What Django does after a write.** Emails and bell rows on commit, offer-expiry timers and announcement fan-out (DBOS), chat pushes (Parley), change logs. Rust sends mail to a file and starts no timers. | A write served by Rust silently skips them. See "Writes" below. |
| 6 | **Media.** Production media is a GCS bucket; the slice reads and writes a folder. | Covers and logos. |
| 7 | **A container.** No Dockerfile, no deploy workflow. The image must be built with cargo (LLVM), with the Node SSR sidecar in it or beside it. | Deploying. |
| 8 | **Logs.** Django writes one wide event per request (ray id, sphere, user, route, status, duration, database time) and sends exceptions to PostHog. | Without the same event plus `backend=rust`, the two servers cannot be compared and errors are invisible. |
| 9 | **Schema drift.** Django owns the migrations; Rust reads the same tables. | At start, Rust compares the live schema with the fixture its tests use and serves nothing (proxies everything) if a table or column it reads is missing. Django deploys first; columns are added before they are used and removed only after Rust stops reading them. |
| 10 | **Wizard state.** The proposal wizard keeps its state in a file session. | Fine for one instance; must move to the database before a second instance. |
| 11 | **The frontend build leans on Django's client.** The chat, the combobox and the cover designer are imported from `src/ludamus/client/src/`, and `vite.config.ts` reads `typegpu` and Font Awesome from `src/ludamus/client/node_modules`. | `npm run build:ssr` fails in a checkout where the Django client's packages are not installed. The image build must install both package sets, or the three imports must become real dependencies of this package. |

## Writes

Three classes, released in this order.

- **Reads.** No side effects. Public pages first.
- **Writes Django only records** (bookmarks, panel create/edit/delete with a
  change log row). Rust writes the same rows in the same transaction; the
  differential tests compare the rows against Django's.
- **Writes Django reacts to** (enrolment, accepting a proposal, submitting
  one, anything that mails, notifies, starts a timer or pushes to chat). Rust
  does not reimplement the reactions. It writes an `outbox` row in the same
  transaction and Django's existing scheduler (DBOS) consumes it and runs the
  code it already has. One table, one consumer, no second mailer. Until that
  exists these routes stay out of `SERVE_ROUTES` and Django serves them.

## Stages

Each stage has an entry gate and an exit gate. Moving back a stage is always
a configuration change.

| Stage | Traffic | Entry gate | Exit gate (to move on) |
| --- | --- | --- | --- |
| 0. Staging | `test.zagrajmy.net` through Rust, all routes it has | Blockers 1 to 4, 7 to 9 and 11. The whole Playwright suite passes against Rust-in-front-of-Django on Postgres (ported routes served by Rust, the rest proxied). | A week of normal use of staging with no error that Django does not also produce. |
| 1. Shadow | Production stays on Django. Traefik mirrors GET requests for one sphere to Rust; responses are dropped. | Stage 0. | Seven days: Rust's 5xx rate at or below Django's for the same routes, p95 below Django's, zero schema refusals. |
| 2. One sphere, reads | One low-traffic sphere's hostname goes to Rust. `SERVE_ROUTES` holds read-only public pages; every POST is proxied. | Stage 1. Blocker 6 for reads. | Seven days at the same thresholds, and a manual pass over the sphere's pages by an organiser. |
| 3. One sphere, plain writes | Add the panel and bookmark routes. | Differential tests for every write family; foreign-id tests; blocker 6 for uploads. | Seven days; change-log rows match Django's shape on a sample. |
| 4. One sphere, reacting writes | Add enrolment, proposals, accept. | The outbox and its Django consumer, with a test per reaction (mail sent, bell row, timer fires, chat push). | Fourteen days including one real event's enrolment opening. |
| 5. More spheres | Add hostnames in batches. | Stage 4. | Each batch holds for three days. |
| 6. Django retires per route | A route leaves Django only when no sphere reaches it through Django for thirty days. | Stage 5 complete. | |

## Rollback and safety

- **One sphere back to Django:** remove its hostname from the Rust service.
- **One route back to Django:** remove it from `SERVE_ROUTES`, restart Rust.
- **Everything:** set `SERVE_ROUTES` empty. Rust becomes a pass-through. If
  Rust itself is down, remove its routers; Django's routers are untouched
  throughout.
- **Automatic:** a GET that fails inside Rust with a 5xx is retried against
  Django once and logged with both outcomes. Never for a POST.
- **Deploys:** Rust has its own image and workflow, deployed after Django
  when both change. A Rust deploy never runs migrations.
- **Sessions and login** stay Django's: Rust reads `django_session` and never
  writes it; `/crowd/` (Auth0 login, callback, logout) is never in
  `SERVE_ROUTES`.

## What is measured

Every request logs the same wide event on both servers plus `backend` and,
on Rust, `served` (`rust`, `proxied`, `fallback`). The dashboard for a stage
is four series per route family, split by backend: request count, 5xx rate,
p50 and p95 duration. The exit gates above are read from it.

## Open, for the owner

- How production's wildcard sphere hostnames are set up in Coolify, and
  whether a more specific hostname router can sit beside the wildcard. The
  repo does not say.
- The first sphere. The owner's lean is the root, `zagrajmy.net`. Server
  request logs for the week to 12 December 2026 show seven spheres with
  traffic: sphere 3 with 32,847 requests, the root (sphere 1) with 10,863,
  then 9,922, 8,544, 3,848, 3,403 and 2,047. The root works as the first
  hostname only because `/crowd/` and every unported route are proxied to
  Django; it is also where unknown hosts land, so stage 1 (shadow) should
  run on it for the full seven days before it serves anything.
- Whether the Django maintainer MCP endpoint (`/mcp/`) is in scope for Rust
  at all, or stays Django's until the end.
