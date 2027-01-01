# Testing Strategy

> Historical reference from the two-backend checkout. Use
> [current verification commands](LOCAL_DEV.md) for Rust.
> Legacy commands require the [0214 checkout].

[0214 checkout]: https://github.com/zagrajmy/ludamus/tree/b44151cbc1d23e31d9c74e3a139bd5f3509c3f13

## E2E first

Choose the cheapest real seam that catches the failure:

- Playwright first for user workflows; produce repeatable evidence of the outcome.
- Integration for IO, views, repositories, templates and repo-wide guards
  (catalogs, template scans, theme contrast).
- Unit tests for isolated logic not adequately covered by those suites.
  Identify failure modes before implementation; reproduce regressions before
  fixing them. Write one test per meaningful failure mode.

Avoid tests of internal call sequences, DTO mappings, constants, thin wrappers
or mocked IO that merely restate implementation.

## Helpers keep Arrange-Act-Assert visible

Helpers arrange or assert, never act; keep the operation and asserted value
visible in the test. No conditional helpers: split behaviors into named
functions. Use keyword-only parameters and factories/builders for complex
fixtures (`tests/unit/import_fakes.py`, `tests/integration/factories.py`).
Share helpers when a second module needs them.

## Unit tests

`mise run test:unit:cov` requires 100% unit coverage of mills, specs and
`tests/unit` itself, independently of E2E coverage. CI, devcheck and pr-fix
run it.

- Mock at the highest level; assert outcomes.
- No DB, filesystem (including `tmp_path` or reading catalogs), network,
  subprocess or `settings` fixture. Mutation tests copy sources elsewhere.

### A mill whose rules live in specs

When a service delegates decisions to pure specs (e.g.
`EventDeletionService.approve` → `decide_approval`), test the rules via
Hypothesis in `tests/unit/specs/test_*_properties.py`
([VERIFICATION.md](VERIFICATION.md)); cover each decision's effects through
view integration tests, not mock-based service unit tests.

Add such a mill to both `MILLS_COVERAGE_OMIT` in `mise.toml` (used by
`test:unit:cov` and `test:unit:cov:diff` in `python_tasks.toml`) and
`do_not_mutate` under `[tool.mutmut]` in `pyproject.toml`.

## Integration tests

Use real infrastructure where possible (test DB, `responses`, dedicated
mock packages). Mock at the lowest boundary; assert side effects and
external requests, not internal call sequences.

### Database fixtures

Default `db` (autouse in `tests/integration/conftest.py`) wraps tests in a
transaction and rolls back. `transactional_db` (or
`@pytest.mark.django_db(transaction=True)`) commits writes and flushes on
teardown. Use it for real transaction behavior: row locks (also mark
`postgres`), visibility across connections/threads, or rollback checks
requiring actual transaction boundaries.

Apply `@pytest.mark.usefixtures("transactional_db")` to the whole test class.
The flush deletes migration-seeded rows (e.g. `0002_default_site`);
`post_migrate` may recreate different rows (`example.com` instead of
`ROOT_DOMAIN`). Do not rely on that changed state.

For `on_commit` behavior, prefer
`django_capture_on_commit_callbacks(execute=True)` with `db`, including
negative assertions. Otherwise an empty mail outbox can pass simply because
the callback never ran.

```python
with django_capture_on_commit_callbacks(execute=True):
    call_command("send_printables_reminders")

assert len(mailoutbox) == 1
```

### Views and commands

Verify status, redirects, context and state using
[assertion conventions](agents/testing-assertions.md). Cover meaningful
context branches (roles, permissions, empty/populated, edges).
Use `assert_response`; reserve `ANY` for incomparable objects.
Paths: `{noun}/{page}/test_url_name.py` (legacy subdomain paths remain
until renamed). Rendered HTML assertions belong in E2E, not view tests.

### Links

Mirror the code layout. Verify adapters with real infrastructure. Skip
conditional-free, error-free thin SDK wrappers; adapter logic, parsing
and error handling require integration coverage.

## End-to-end tests

Playwright (TypeScript, `tests/e2e`) covers user-reachable behavior in a real
browser. Combine related actions when useful; leave per-branch context
coverage to integration tests. Use accessible locators and put screenshots
in the PR rather than test code.

Client coverage: Chromium V8 coverage maps through inline sourcemaps to
`src/ludamus/client/src/*.ts`, producing `coverage-client/lcov.info`.
CI uploads the combined report once all shards finish (Codecov `client`
flag); a partial first upload can leave a stale status.

The Rust site's pages are measured the same way by its SQLite e2e jobs
(Codecov `rust-client` flag, `coverage-rust-client/lcov.info`), including the
parts of Django's client they import. Locally, with `E2E_COVERAGE=1` set for
both, run `npm run build:ssr` in `laravel-rust` and then `mise run rust:e2e`.
The Rust server's own code is not measured.

Treat coverage as a ceiling: unloaded modules disappear from the denominator,
independent `browser.newContext()` pages are not measured, and Firefox-only
behavior contributes no coverage.
