# Ludamus

Rust application and React frontend in laravel-rust. See [local setup](docs/LOCAL_DEV.md)
and [deployment and rollback](docs/DEPLOYMENT.md).

## Architecture and security

- Match surrounding code. Lint suppressions require explicit per-case approval.
- Preserve published migrations and upgrade paths. Cover both empty and upgraded databases.
- Keep Cloudflare as the trusted ingress. Never trust arbitrary forwarded headers.
- Panel access is not object authorization. Scope every request-supplied ID
  (URL or body) to the current event/sphere in the service before reading or
  writing. Foreign IDs return 404/422 without side effects; cover this in tests.
## Product design

- For user-facing changes, use [product-design](.claude/skills/product-design/SKILL.md).
  Respect the user's time: eliminate redundant information, needless choices
  and clicks. Keep view switchers, filters and sorting semantically distinct;
  preserve the shape of the data (e.g. tag clouds versus definition lists).

Use existing shared components and Tailwind. Include screenshots for visual changes.

## Verification

- Run `mise run check` and affected browser specs per the local setup guide.
  Report gaps. Never raise lint budgets to hide regressions.
- Cover happy and edge cases, errors, logging, translations, keyboard accessibility
  and authorization. Keep secrets out of the repository.
- Prefer browser tests with accessible locators for behavior, integration tests
  for IO and isolated tests for otherwise inaccessible failure modes.
  Write unit tests before their implementation.

## ui-sdk

- `laravel-rust/` builds its React controls on `@ui-sdk/react` and
  `@ui-sdk/core`. Before using ui-sdk, follow the `ui-sdk` skill
  (`.agents/skills/ui-sdk/`) if it is installed, and read
  `laravel-rust/node_modules/@ui-sdk/react/docs/llms.txt`. To build a new
  component, also search `laravel-rust/node_modules/@ui-sdk/react/docs/core.md`
  by heading, and read `rendering.md` next to it.
