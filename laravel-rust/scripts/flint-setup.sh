#!/usr/bin/env bash
# Installs flint (https://github.com/Ataraxy-Labs/flint) at the commit the
# slice was measured with. It has no release binaries for our setup, so this
# builds it from source with the nightly its rust-toolchain.toml pins
# (about two minutes on four cores), then puts `flint` on PATH.
set -euo pipefail
commit=cc60fe279023d400b2518d787a78f8d0ca2515e4
installed="$HOME/.flint/bin/flint"
if [ ! -x "$installed" ]; then
  source_dir="${FLINT_SOURCE_DIR:-$HOME/.cache/flint-src}"
  git init -q "$source_dir"
  git -C "$source_dir" fetch -q --depth 1 https://github.com/Ataraxy-Labs/flint.git "$commit"
  git -C "$source_dir" checkout -q --detach FETCH_HEAD
  # NOTE: mise exports RUSTUP_TOOLCHAIN, which beats flint's rust-toolchain.toml.
  (cd "$source_dir" && env -u RUSTUP_TOOLCHAIN cargo build --release -p rustc_codegen_flint -p flint-tool)
  "$source_dir/target/release/flint" setup
  rm -rf "$source_dir"
fi
bin_dir="${FLINT_BIN_DIR:-$HOME/.local/bin}"
mkdir -p "$bin_dir"
ln -sf "$installed" "$bin_dir/flint"
"$installed" doctor
