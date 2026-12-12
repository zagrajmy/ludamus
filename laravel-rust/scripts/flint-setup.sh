#!/usr/bin/env bash
# Installs flint (https://github.com/Ataraxy-Labs/flint) at the commit the
# slice was measured with. It has no release binaries for our setup, so this
# builds it from source with the nightly its rust-toolchain.toml pins.
set -euo pipefail
commit=cc60fe279023d400b2518d787a78f8d0ca2515e4
if command -v flint >/dev/null || [ -x "$HOME/.flint/bin/flint" ]; then
  "$HOME/.flint/bin/flint" doctor
  exit 0
fi
source_dir="${FLINT_SOURCE_DIR:-$HOME/.cache/flint-src}"
if [ ! -d "$source_dir/.git" ]; then
  git init -q "$source_dir"
  git -C "$source_dir" remote add origin https://github.com/Ataraxy-Labs/flint.git
fi
git -C "$source_dir" fetch -q --depth 1 origin "$commit"
git -C "$source_dir" checkout -q --detach FETCH_HEAD
(cd "$source_dir" && cargo build --release -p rustc_codegen_flint -p flint-tool)
"$source_dir/target/release/flint" setup
"$HOME/.flint/bin/flint" doctor
echo "Add $HOME/.flint/bin to PATH."
