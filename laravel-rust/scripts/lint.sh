#!/usr/bin/env bash
# The slice's gate: no raw control outside Tessera, formatting, SQL both databases run, then
# Clippy with every warning an error.
set -euo pipefail
cd "$(dirname "$0")/.."
node scripts/tessera-lint.mjs
cargo fmt --all -- --check
bash scripts/sqlite-only.sh
cargo clippy --all-targets --all-features --locked -- -D warnings
scripts/types.sh check
