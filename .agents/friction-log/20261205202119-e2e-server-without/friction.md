---
title: 'E2E server without a client build answers 500 and floods its log'
severity: 'minor'
---

## Expected Behavior

Starting the e2e Django server without `src/ludamus/static/vite/manifest.json` fails at start-up, or at least fails quietly per request.

## Current Behavior

Ran the Playwright specs against Django after reseeding without the client build step. `django_vite` only warns at start (W001); every page then raises `DjangoViteAssetNotFoundError`, including the error page itself. `.env.e2e` points `POSTHOG_HOST` back at the app, so each shipped log batch (`POST /i/v1/logs`) also answers 500 with a traceback, which is logged and shipped again. The server log reached 7 GB in two hours and the run never finished.

## Possible Solution

Turn the missing manifest into a start-up error under `.env.e2e`, or have the e2e server answer `/i/` without logging at INFO or above.

## Minimal Reproducible Example

`rm -r src/ludamus/static/vite`, then `mise run test:e2e:serve` and open any page; watch the server log grow.

## Context

Cost two two-hour baseline runs in the rat-stack experiment before the cause was visible. The experiment's harness now refuses to start Django without the manifest.
