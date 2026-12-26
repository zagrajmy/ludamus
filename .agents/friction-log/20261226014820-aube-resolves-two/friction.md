---
title: 'Aube resolves two copies of the same React types in a reused global store'
severity: 'minor'
---

## Expected Behavior

A frozen install should yield one set of React types.

## Current Behavior

After upgrading Aube, frimousse found @types/react in the old virtual-store root while the client used virtual-store/v1; ts-check failed on three emoji picker refs.

## Possible Solution

Use npm_config_enable_global_virtual_store=false for a local reinstall.

## Minimal Reproducible Example

Run aube install --force --frozen-lockfile and mise run ts-check with both virtual store layouts present.

## Context

Aube 2.12.0, macOS.
