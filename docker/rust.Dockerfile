# The Laravel Rust server (laravel-rust/) and its Node SSR sidecar, for production.
# Built from the repository root:
#   docker build -f docker/rust.Dockerfile -t zagrajmy-rust .
# docker/compose/rust.prod.yaml runs it the way docker/compose/prod.yaml runs Django.

# --- The pages: Polish catalog, client bundle and SSR bundle (`npm run build:ssr`) ---
FROM node:26.13.1-bookworm-slim AS pages
WORKDIR /app
# The pages import Django's client scripts and resolve their packages from the Django
# client's node_modules, installed as docker/Dockerfile installs them.
RUN npm install --global @endevco/aube@2.10.1 pnpm@11.3.0
COPY .npmrc aube-workspace.yaml aube-lock.yaml package.json ./
COPY patches ./patches
COPY tests/e2e/package.json ./tests/e2e/
COPY workers/parley/package.json ./workers/parley/
COPY src/ludamus/client/package.json ./src/ludamus/client/
RUN aube install --filter ./src/ludamus/client --frozen-lockfile --no-optional
# scripts/catalog.mjs reads Django's catalog with the Node rewrite's parser.
COPY experiment ./experiment
WORKDIR /app/experiment
RUN pnpm install --frozen-lockfile --filter zagrajmy-experiment --filter @zagrajmy/i18n
WORKDIR /app/laravel-rust
COPY laravel-rust/package.json laravel-rust/package-lock.json ./
RUN npm ci
COPY src/ludamus/client /app/src/ludamus/client
COPY src/ludamus/locale /app/src/ludamus/locale
COPY laravel-rust ./
RUN npm run build:ssr && npm prune --omit=dev

# --- The server: built with cargo on the toolchain the gates use ---
FROM rust:1.100.1-bookworm AS server
WORKDIR /app/laravel-rust
COPY laravel-rust/Cargo.toml laravel-rust/Cargo.lock laravel-rust/build.rs ./
COPY laravel-rust/src ./src
COPY laravel-rust/database ./database
COPY laravel-rust/resources/mcp ./resources/mcp
COPY laravel-rust/.cargo ./.cargo
RUN cargo build --release --locked && strip target/release/zagrajmy-rust

# --- Runtime: the binary, the bundles, and what the server reads beside them ---
FROM node:26.13.1-bookworm-slim AS prod
# NOTE: the node image's own `node` user (uid 1000) runs both processes.
WORKDIR /app/laravel-rust
COPY --from=server --chown=root:root /app/laravel-rust/target/release/zagrajmy-rust /usr/local/bin/zagrajmy-rust
COPY --from=pages /app/laravel-rust/bootstrap ./bootstrap
COPY --from=pages /app/laravel-rust/node_modules ./node_modules
COPY --from=pages /app/laravel-rust/package.json ./package.json
COPY --from=pages /app/laravel-rust/public/build ./public/build
COPY --from=pages /app/laravel-rust/resources/js/i18n ./resources/js/i18n
COPY laravel-rust/public/favicon.ico ./public/favicon.ico
COPY laravel-rust/resources/views ./resources/views
# Django's static files (favicon variants, placeholders) and Markdown pages, where the
# server finds them in the repository: ../src/ludamus/{static,content}.
COPY src/ludamus/static ./public/static
COPY src/ludamus/content /app/src/ludamus/content
RUN mkdir -p storage/framework/sessions storage/mail /app/media \
    && chown -R node:node storage /app/media
USER 1000:1000
ENV SERVER_HOST=0.0.0.0 \
    SERVER_PORT=8000 \
    INERTIA_SSR=true \
    SESSION_DRIVER=file \
    LOG_CHANNEL=stdout \
    MEDIA_ROOT=/app/media
EXPOSE 8000
STOPSIGNAL SIGTERM
# Django's deploy probes /healthz/ on localhost, which checks the database
# (`gates/web/django/urls.py`); like Django, it answers only a host ALLOWED_HOSTS lists.
HEALTHCHECK --interval=30s --timeout=10s --start-period=20s --retries=3 \
    CMD ["node", "-e", "fetch('http://localhost:8000/healthz/').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# Django's `prod-start` (docker/mise.toml), for Coolify's single container: migrate, then
# serve; `exec` leaves the server as PID 1, so the stop signal reaches it.
CMD ["sh", "-c", "zagrajmy-rust migrate --force && exec zagrajmy-rust serve"]
