---
title: 'Aube reports a shorter cooldown than Ludamus configures'
severity: 'minor'
---

## Expected Behavior

Aube should report the configured seven-day release-age limit when it blocks an exact pin.

## Current Behavior

With `min-release-age=7` and `paranoid: true`, Aube 2.10.1 rejected the fresh `@hasparus/oxlint-config@0.5.0` pin with `ERR_AUBE_NO_MATURE_MATCHING_VERSION`, but reported a 1,440-minute minimum. The package was too new under either limit.

## Possible Solution

Check how Aube interprets the npm `min-release-age` setting alongside its paranoid-mode default.

## Minimal Reproducible Example

Pin a recently published package in the client manifest and run `mise exec -- aube install --lockfile-only` from the repository root.

## Context

The oxlint config update needs to wait for the full repository cooldown. No exceptions or lockfile edits were made.
