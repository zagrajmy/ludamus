---
title: 'Bend bootstrap on macOS reports a false checksum mismatch'
severity: 'minor'
---

## Expected Behavior

`formal/check.sh formal/announcements` verifies the pinned archive and runs the proofs from a cold cache.

## Current Behavior

On macOS arm64, `/sbin/sha256sum` rejects `--check --status`. The script reports a checksum mismatch and deletes the download. With only `/usr/bin:/bin` on PATH, `shasum` succeeds but Bash 3.2 stops at the empty `tar_flags` array under `set -u`.

## Possible Solution

Use `shasum -a 256` on Darwin and pass the GNU tar flags only on GNU tar. Checking the pinned SHA-256 with shasum and extracting the verified archive manually let the proof run.

## Minimal Reproducible Example

`XDG_CACHE_HOME=$(mktemp -d) formal/check.sh formal/announcements` on macOS with the system tools.

## Context

Verifying the conditional event announcement claim in PR #2135.
