# Egress-restricted sandboxes

> Historical reference from the two-backend checkout. Use
> [current verification commands](../LOCAL_DEV.md) for Rust.
> Legacy commands require the [0214 checkout].

[0214 checkout]: https://github.com/zagrajmy/ludamus/tree/b44151cbc1d23e31d9c74e3a139bd5f3509c3f13

The remote SessionStart hook (`.claude/hooks/session-start.sh`) automates
provisioning. Use normal `mise run` tasks; if setup is incomplete, retry
`mise install` with the session's `MISE_ENV=sandbox`. Laptops are unaffected.

Claude Code web images have blocked GitHub downloads (including the API);
npm, PyPI, crates.io, Go module proxy, apt, jsDelivr and the Playwright CDN
have been reachable. The current hook and `mise.sandbox.toml` are the source
of truth; recheck actual failures rather than assuming these constraints
are permanent.

## Provisioning constraints

- **Tool aliases:** `mise.sandbox.toml` overlays `mise.toml`: hk via cargo,
  shellcheck/hadolint via PyPI, actionlint/dockerfmt via Go. Add a reachable
  alias/substitute when adding a GitHub-release tool. hk's cargo backend
  cannot use the GitHub workflow signing policy, so its overlay replaces the
  full entry; bump both version pins together.
- **Python:** the hook installs pipx and creates `./.venv` via
  `pipx run uv venv --python 3.14` because older sandbox Python and Poetry's
  interpreter handoff failed. Disabling mise Python disables its venv
  creation. `poetry.toml` keeps Poetry's environment in-project; tasks expect
  the resulting binaries on PATH.
- **npm:** aube and ast-grep already use npm. Use `@endevco/aube`, not the
  squatted unscoped package. `docker/mise.toml` intentionally pins GitHub.
- **Preinstalled tools:** a GitHub-layout install can conflict with its alias
  and leave no shim. The hook purges and reinstalls only affected tools
  missing a shim after install.
- **Version pins:** PyPI wrapper revisions differ from upstream versions
  (e.g. shellcheck-py 0.11.0.1). Keep `prefix:` pins for shellcheck and
  hadolint so both the wrappers and GitHub release backends resolve.
- **hk alias refused:** if mise rejects the hk pin's `workflow` option on the
  cargo backend, every `mise run` aborts before the task body;
  `MISE_TASK_RUN_AUTO_INSTALL=false mise run <task>` skips the install step.

## Browser tests

- The image's `/opt/pw-browsers` may lag the pinned Playwright version.
  `mise run test:e2e:install` installs the required builds. If it fails,
  the hook retries `aube install` and installs each browser separately
  (`test:e2e:install:browser`), so one failed download doesn't block others.
  Missing host libraries (notably WebKit) can be warnings even after a
  successful install.
- Node/Python may not resolve `*.localhost` automatically. The hook maps
  `ludamus`, `another`, `foreign`, `feed`, `crew`, `council` in `/etc/hosts` so
  Node-side requests to them (a spec's `request.get`, a followed redirect)
  resolve. Add new fixed subdomains used by Node/Python there; portless
  manages its own routes.
