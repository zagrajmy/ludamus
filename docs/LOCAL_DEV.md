# Local development

Use the Node and aube versions in mise.toml and Rust 1.100.1 with rustfmt and Clippy.
From the root of a clean checkout run

```sh
mise install
mise exec -- aube install
cd laravel-rust
npm ci
npm run build:ssr
npm run types:check
bash scripts/lint.sh
cargo test --locked
```

For PostgreSQL 16, set `TEST_POSTGRES_URL` to a disposable database where the
test user can create schemas. Run `cargo test --locked --tests`. Never use an
application database as the test URL.

## Local app

From laravel-rust, copy .env.example to .env on first setup. Generate
independent local keys for APP_KEY (`base64:` followed by the output of
`openssl rand -base64 32`) and DJANGO_SECRET_KEY. Keep the existing signing
secret when upgrading a real installation. Set APP_URL, ROOT_DOMAIN (including
the local port) and ALLOWED_HOSTS to match the site. For subdomain handoff use
a registrable test parent, wildcard loopback DNS and a session cookie scoped
to that parent.

```sh
mkdir -p storage/app
ln -s ../../src/ludamus/static public/static
touch storage/app/dev.sqlite3
cargo run --locked -- migrate --force
node bootstrap/ssr/app.js &
cargo run --locked
```

An empty database has a schema but no root organization. Use an isolated fixture
or provision django_site and sphere for the chosen host. The image smoke check
shows the minimum SQL. Never replace a populated database with a fixture.

## Browser tests

CI makes time-relative browser data and signed test sessions in an isolated
checkout of the 0214 fixture generator at
`b44151cbc1d23e31d9c74e3a139bd5f3509c3f13`.
It builds the browser and server artifacts separately from the candidate.
Only this legacy fixture job still needs the old Python toolchain.

For a local SQLite run, download the current CI run's `laravel-rust-seed-sqlite`
artifact into a temporary directory. In a clean disposable checkout, extract
its seed.tgz at the repository root, then run

```sh
mise run test:e2e:install:node
mise exec -- aube exec --no-install -C tests/e2e \
  playwright install --only-shell chromium
(cd laravel-rust && npm ci && npm run build:ssr && cargo build --locked --release)
ln -s ../../src/ludamus/static laravel-rust/public/static
node laravel-rust/harness/e2e.ts --rust panel-tracks.spec.ts --project=chromium
```

For the full suite see .github/actions/rust-e2e/action.yml for host aliases and
the PostgreSQL restore. Browser fixtures are mutable. Restore before repeating
one-way actions. The harness uses ports 8000, 8001 and 13714.
