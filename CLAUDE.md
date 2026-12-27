# Ludamus

Django event management. Python 3.14, Poetry, mise.

## Working here

- Discover tasks with `mise tasks`; setup and local tooling: [docs/LOCAL_DEV.md](docs/LOCAL_DEV.md).
- Match surrounding code. Use keyword-only parameters for functions/methods
  with 3+ arguments (excluding self). Keep comments for non-obvious constraints
  (`NOTE:`, `SAFETY:`, `HACK:`, `TODO:` with issue link), not narration.
  No single-line files. Reserve `test`/`tested` for pytest; production uses
  check/validation/verification.
- Lint suppressions (including noqa, type ignore, pylint directives) require
  explicit per-case approval; no global lint disables.
- Prefer settings or MCP operations over unnecessary migrations. Never rename,
  renumber or edit migrations on main. Resolve conflicts by renumbering branch
  migrations in order, repointing the first dependency to main's leaf and
  dropping branch merge migrations. Resolve `django.po` conflicts with
  `mise run messages-resolve`.
- Report meaningful toolchain friction via [Frog](.agents/friction-log/README.md)
  (`mise run frog -- list`, `mise run frog -- log`).

## Architecture and security

- Backend work: use the `glimpse` skill and
  [architecture map](docs/agents/architecture.md). Views call
  `request.services` for DTOs, not Django models. Mills own transactions and
  depend on specific repo protocols and `TransactionProtocol`.
  Follow glimpse's import and facade rules; otherwise keep `__init__.py` empty
  and import symbols from their defining modules.
- Panel access is not object authorization. Scope every request-supplied ID
  (URL or body) to the current event/sphere in the service before reading or
  writing. Foreign IDs return 404/422 without side effects; cover this in tests.
- Use `get_client_ip` in `gates/web/django/helpers.py`. Cloudflare is the
  trusted ingress; direct reads of REMOTE_ADDR or forwarding headers are not
  valid client-IP lookups. See [deployment](docs/DEPLOYMENT.md).

## Product design

- For user-facing changes, use [product-design](.claude/skills/product-design/SKILL.md).
  Respect the user's time: eliminate redundant information, needless choices
  and clicks. Keep view switchers, filters and sorting semantically distinct;
  preserve the shape of the data (e.g. tag clouds versus definition lists).
- Use tessera (`src/ludamus/gates/web/django/templatetags/tessera/`), shared
  component partials and Tailwind. `extra_class` is for layout; don't duplicate
  utilities in CSS.
- Visual changes include screenshots in the PR:
  `mise run shots -- / /events` (local server on :8000); in sandboxes,
  publish screenshots via /here-now and link them.

## Verification

- Deliver happy-path and relevant edge-case coverage, useful errors, meaningful
  logs for new paths, reversible schema changes, translations, keyboard-accessible
  semantic HTML, authorization and no new secrets.
- [Testing strategy](docs/TESTING_STRATEGY.md) and
  [assertion conventions](docs/agents/testing-assertions.md) govern tests.
  Never write unit tests after the code they test. Prefer E2E for behavior,
  integration for IO, isolated tests for failure modes the other suites miss.
  Test behavior, not implementation details. Put rendered HTML assertions in
  Bloodwright, not Python view tests; remove legacy markup assertions in tests
  you touch. E2E uses accessible locators, not CSS/IDs; screenshots belong in
  PRs, not test code.
- Run affected E2E specs with
  `mise run test:e2e -- tests/<name>.spec.ts --project=chromium`, not the
  hour-long full suite (CI runs it). Report checks run and gaps in the PR.
- Debt: `tingle report --diff` explains net growth;
  `mise run lint:tingle` is separate from `mise run check`. Justify unavoidable
  additions; never game metrics. Fix fallow findings instead of rebaselining
  them away; after genuine improvements use `mise run fallow:baseline`.
  Register new Vite inputs outside `src/*.ts` in `src/ludamus/client/.fallowrc.json`.

## ui-sdk

- `laravel-rust/` builds its React controls on `@ui-sdk/react` and
  `@ui-sdk/core`. Before using ui-sdk, follow the `ui-sdk` skill
  (`.agents/skills/ui-sdk/`) if it is installed, and read
  `laravel-rust/node_modules/@ui-sdk/react/docs/llms.txt`. To build a new
  component, also search `laravel-rust/node_modules/@ui-sdk/react/docs/core.md`
  by heading, and read `rendering.md` next to it.

## Task-specific references

- [Maintainer MCP](docs/agents/mcp.md), [troubleshooting](docs/agents/troubleshooting.md).
  Claude web sandboxes use the PostHog/Cloudflare connectors; project MCP
  auth warnings for those two servers are expected.
- [Sandbox toolchain](docs/agents/sandbox.md), [URL conventions](docs/CODE_LAYOUT.md).
- [Staging](docs/DEPLOYMENT.md#7-staging-testzagrajmynet),
  [moderation](docs/agents/moderation.md), [formal verification](docs/VERIFICATION.md).
