---
title: 'SonarJS fails to load when ts-api-utils resolves TypeScript 7'
severity: 'minor'
---

## Expected Behavior

Oxlint loads the shared React rules alongside the application's TypeScript 7 compiler.

## Current Behavior

With npm and TypeScript 7.0.2, loading eslint-plugin-sonarjs throws "Cannot read properties of undefined (reading 'Intrinsic')" in ts-api-utils 2.5.0. Oxlint stops before linting any files.

## Possible Solution

Keep the npm override for ts-api-utils on TypeScript 6.0.3 until the plugin stack supports the new compiler API. Verify with a clean install: an incremental install kept the incompatible peer.

## Minimal Reproducible Example

In a disposable copy of laravel-rust, remove overrides.ts-api-utils, remove node_modules and regenerate the lockfile. Run npm install and npx vp lint resources/js/tessera/Button.tsx.

## Context

The application can still use TypeScript 7 and tsrs 7.1.0. Only the lint dependencies need the older API.
