#!/usr/bin/env bash
# The TypeScript types generated from the Rust structs (ts-rs) live in resources/js/generated.
#   scripts/types.sh generate   rewrite them from the structs
#   scripts/types.sh check      fail when the committed files differ from what the structs generate
set -euo pipefail
cd "$(dirname "$0")/.."
dir=resources/js/generated

generate() {
  rm -rf "$dir"
  cargo test --quiet --locked --lib export_bindings > /dev/null
  # NOTE: the repository hooks reject trailing whitespace, which ts-rs leaves after a field list.
  sed -i 's/[[:space:]]*$//' "$dir"/*.ts
}

case "${1:-}" in
generate)
  generate
  ;;
check)
  snapshot=$(mktemp -d)
  trap 'rm -rf "$snapshot"' EXIT
  mkdir -p "$dir"
  cp -R "$dir/." "$snapshot"
  generate
  if diff -r "$snapshot" "$dir"; then
    exit 0
  fi
  rm -rf "$dir"
  mkdir -p "$dir"
  cp -R "$snapshot/." "$dir"
  echo "resources/js/generated is stale: run 'npm run types:generate' and commit the result" >&2
  exit 1
  ;;
*)
  echo "usage: scripts/types.sh generate|check" >&2
  exit 2
  ;;
esac
