---
title: 'Changing one override makes aube re-resolve unrelated packages'
severity: 'minor'
---

## Expected Behavior

Raising one pin in `pnpm.overrides` changes only that package in `aube-lock.yaml`.

## Current Behavior

With aube 2.10.1, I raised the `dompurify` override and ran `mise exec -- aube install --lockfile-only`. The lockfile diff was 156 insertions and 170 deletions, including `esbuild` and `yaml` bumps.

## Possible Solution

Restore the lockfile, edit the package's entries by hand, then check with `mise exec -- aube install --frozen-lockfile`.

## Minimal Reproducible Example

Raise the `dompurify` override in `package.json`, run `mise exec -- aube install --lockfile-only`, then `git diff --stat`.

## Context

A one-package security fix needs a manual lockfile edit to stay reviewable.
