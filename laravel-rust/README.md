# Zagrajmy on Laravel Rust (benchmark slice)

A port of a slice of Zagrajmy to Laravel Rust 0.2 with Inertia v3, React 19,
`@ui-sdk/react` and Tailwind, built to compare against Django. It reads
Django's SQLite tables and Django's
`sessionid` cookie. The public pages only read; the panel's facilitator pages
write Django's tables (one transaction per write, with Django's change-log
rows), and the proposal wizard's entry page creates the event's
proposal-settings row on GET as Django does. Open the database read-write
(`?mode=rw`).

## Run it

```sh
# .env: set APP_KEY (base64:<32 random bytes>) and DJANGO_SECRET_KEY
cp .env.example .env
# then point django_site domains at :8040
cp ../dev.e2e.sqlite3 storage/app/dev.sqlite3
# Django's static files (favicon, placeholders)
ln -s ../../src/ludamus/static public/static
npm install
npm run build:ssr             # Polish catalog, client bundle, SSR bundle
node bootstrap/ssr/app.js &   # SSR sidecar; Laravel Rust expects it on 127.0.0.1:13714
CARGO_BUILD_JOBS=2 cargo run --release -- migrate --force   # the server's own tables
CARGO_BUILD_JOBS=2 cargo run --release
```

`npm run catalog` writes `resources/js/i18n/pl.json` from Django's catalog
(`scripts/po.mjs` parses `src/ludamus/locale/pl/LC_MESSAGES/django.po`). Both
the pages and the Rust handlers (for titles) read it.

### Faster builds with flint

`mise run flint:setup` (`scripts/flint-setup.sh`) installs [flint](https://github.com/Ataraxy-Labs/flint),
which runs the same cargo commands through an LLVM-free backend and a
content-addressed store shared by every checkout on the machine. Use
`flint build --release`, `flint run --release` and `flint test` in place of
the cargo commands above; `Cargo.toml` and `Cargo.lock` are untouched.

Measured on this slice, 4 cores, empty caches, 12 December 2026:

| | cargo 1.100.1 | flint 0.1.3 |
| --- | --- | --- |
| Cold `build --release` | 223 s | 118 s |
| One-statement edit, `build --release` (median of 3) | 22.8 s | 8.8 s |
| Same sources already built on this machine | | 0.4 s |
| Cold `test --no-run` | 66 s | 64 s |

The flint-built server answered the benchmark pages as fast as the cargo-built
one (two rounds each, differences inside the run-to-run noise), and the 92
tests pass under both.

Limits: flint compiles with `nightly-2026-11-13`, not the stable toolchain, so
the gates (`scripts/lint.sh`, `cargo test --locked`) and any binary that is
benchmarked for the report or deployed are still built with cargo.

`scripts/lint.sh` is the Rust gate: `cargo fmt --check`, then strict Clippy
(the `[lints]` table in `Cargo.toml`, thresholds in `clippy.toml`) with
warnings as errors.

`npm run types:check` type-checks the pages with `tsrs` (Cloudflare and
VoidZero's Rust port of TypeScript 7.1, pinned in `package.json`). It prints
the same diagnostics as Microsoft's compiler but exits 2 where `tsc` exits 1.
`npm run types:check:tsc` runs the reference `tsc` (TypeScript 7.0.2) to
compare when `tsrs` reports something surprising.

## Schema and migrations

The server's migrations (`database/migrations/`, the framework's `migrate`)
own the schema: the first is the baseline, Django's schema as its migrations
leave it (`database/schema/django-baseline.{sqlite,pgsql}.sql`), which an
empty database gets and a database Django built only records; the second
makes the job queue, `rust_job`. Run `zagrajmy-rust migrate --force` before a
server starts; the e2e harness does.

## End-to-end suite

`harness/e2e.ts` runs the repository's Playwright specs (`tests/e2e`,
unmodified) against the release server: it migrates, starts the server and
the SSR sidecar on `:8000`, runs the `chromium` and `chromium-auth` projects
and stops both. From the repo root, with the seed (`mise run test:e2e:prep`),
`npm run build:ssr` and `cargo build --release` done:

```sh
mise run rust:e2e -- feed-cards.spec.ts panel-bans.spec.ts
mise run rust:e2e -- --baseline feed-cards.spec.ts   # the same specs on Django
```

With `E2E_DATABASE_URL=postgres://user:password@host:5432/name` the server
runs on that Postgres database; `mise run rust:e2e:reseed`
(`scripts/reseed.sh`) with the same variable seeds it with Django's prep.
Each run writes its JSON report, Playwright's artifacts and the server log to
`harness/results/<time>-<target>/` (git-ignored). The harness is plain
TypeScript that Node runs as it is; `npm run types:check` covers it.

## Integration tests

`tests/` builds each test's database from empty with those migrations.
`tests/schema.rs` checks the result against `tests/fixtures/schema.sql`,
Django's tables without rows as Django's migrations make them. After a Django
migration, regenerate the fixture from a seeded database with
`npm run schema:fixture -- path/to/dev.sqlite3`, and copy it over the baseline
until Django's migrations freeze (`RELEASE.md`).

## Postgres

Production runs Postgres; the app grew up on SQLite. Every test in `tests/`
runs on SQLite, and on Postgres when
`TEST_POSTGRES_URL=postgres://user:password@host/database` is set: each test
then migrates a schema of its own (`tests/support/mod.rs`), and
`tests/schema.rs` compares it with `tests/fixtures/schema.pg.sql`. Regenerate
that fixture after a Django migration: run
`django-admin migrate` with `USE_POSTGRES=1` against an empty database, then
`bash scripts/schema-fixture-pg.sh <its URL>`.

Write SQL both databases run. `scripts/sqlite-only.sh` (part of
`scripts/lint.sh`) fails on what only SQLite runs: `json_each` (spread ids with
`IN ({...ids})`, through `dialect::id_list` when the list may be empty),
SQLite's JSON functions, two-argument `MIN`/`MAX` (write a `CASE`),
`datetime()`, booleans compared with `0`/`1` (write `TRUE`/`FALSE`),
`INSERT OR` (`ON CONFLICT DO NOTHING`), `COLLATE NOCASE` and a `LIKE` on input
without `LOWER` on both sides (SQLite's `LIKE` ignores case, Postgres's does
not), `GROUP_CONCAT` (`string_agg`), `?` placeholders (`$1`), an unquoted
`user` table, a time parameter as text (`now: &str`) and a time column read as
`String`. What has to differ lives in `src/dialect.rs` and, for the tests, in
`tests/support/mod.rs`; the scan skips those two.

A time column is `timestamptz` there, which takes and gives no text: bind and
read times as `crate::stamp::Stamp` (`stored()` makes one), not `String`. A
`UUIDField` takes a `dialect::DjangoUuid`. A `date` column takes and gives
`laravel::time::civil::Date`. A `jsonb` column takes a `dialect::JsonText` and
is read through `CAST(x AS TEXT)`, also before `LOWER` or `COALESCE` (the scan
flags it). A `numeric` column takes `CAST({value} AS NUMERIC)` and is read as
`CAST(x AS DOUBLE PRECISION)` into an `f64`. A literal for a boolean column or a
`bool` field is `TRUE`/`FALSE`, never `0`/`1`. In `ON CONFLICT DO UPDATE`,
name the stored value through its table (`event_panel_settings.column`), since
a bare column is ambiguous on Postgres. Seat decisions lock the session row
and then the people (`enroll::lock_session`, `enroll::lock_people`), as Django's
`SeatDesk` does; on SQLite the write lock (`crate::write`) does that job.

## Page types come from the Rust structs

A struct sent to a page as props, or returned as JSON, derives `ts_rs::TS` next
to `Serialize` and carries `#[ts(export)]`; serde's `rename_all`, `tag`,
`flatten` and `skip` apply to the TypeScript too. The page imports the type
from `resources/js/generated/` (committed, never edited by hand) and keeps no
twin. Where `Serialize` hands over a `&'static str` that stands for a few
values, name them on the field with `#[ts(type = "\"a\" | \"b\"")]`; when two
structs share a name, give one `#[ts(rename = "...")]`.
`npm run types:generate` rewrites the folder (`TS_RS_EXPORT_DIR` and
`TS_RS_LARGE_INT` are set in `.cargo/config.toml`, so `i64` is `number`).
`scripts/lint.sh` ends with `scripts/types.sh check`, which regenerates and
fails when the committed files differ from what the structs produce.

Props that a handler assembles with `props!` or `json!` (the page's own top
level, the Inertia flash, the proposal wizard) have no struct, so their
TypeScript stays hand-written.

## Benchmark

[BENCHMARKS.md](BENCHMARKS.md) has the latest numbers against Django and how
`benchmarks/run.sh` produces them. It builds nothing: build the release binary
and the SSR bundle first.
