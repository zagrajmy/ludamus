# Zagrajmy on Laravel Rust (benchmark slice)

A read-only port of eight Zagrajmy pages to Laravel Rust 0.2 with Inertia v3,
React 19, `@ui-sdk/react` and Tailwind, built to compare against Django and the
Node rewrite in `experiment/`. It reads Django's SQLite tables and Django's
`sessionid` cookie; it never writes to the database.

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
CARGO_BUILD_JOBS=2 cargo run --release
```

`npm run catalog` writes `resources/js/i18n/pl.json` from the Node rewrite's
export of Django's catalog. Both the pages and the Rust handlers (for titles)
read it.

## Benchmark

`node experiment/evals/benchmarks/bench-all.ts --only rust` from the repo root
builds nothing: build the release binary and the SSR bundle first. Variants:
`rust-ssr-capped` (`TOKIO_WORKER_THREADS=2`), `rust-ssr` (default threads) and
`rust-csr-capped` (no sidecar: an empty shell until JavaScript runs).
