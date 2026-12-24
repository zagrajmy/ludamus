---
title: 'Aube lifecycle scripts fail to spawn in Codex Cloud'
severity: 'minor'
---

## Expected Behavior

The locked client dependencies install and run their lifecycle scripts.

## Current Behavior

Aube 2.10.1 fails to spawn esbuild's postinstall with `Invalid argument (os error 22)` on Node.js 26.13.1 and 26.15.1 in the same Cloud workspace.

## Possible Solution

## Minimal Reproducible Example

Run `aube install --filter ./src/ludamus/client --frozen-lockfile --no-optional` in Codex Cloud with the pinned Aube version.

## Context

The failure blocked the standard install during Node.js patch validation. Installing the locked client dependencies with `--ignore-scripts` and invoking the installed TypeScript and Vite binaries directly allowed the typecheck and build to pass on 26.15.1.
