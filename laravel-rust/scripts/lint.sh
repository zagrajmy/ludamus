#!/usr/bin/env bash
# The slice's gate: no raw control outside Tessera, no unmasked personal text, formatting, SQL
# both databases run, then Clippy with every warning an error.
set -euo pipefail
cd "$(dirname "$0")/.."
npm run check:policy
npm run lint:policy
node --test scripts/lint-budget.test.mjs
npm run lint:ci
cargo fmt --all -- --check
bash scripts/sqlite-only.sh
cargo clippy --all-targets --all-features --locked -- -D warnings
scripts/types.sh check
