# Local development

```bash
poetry install      # in a fresh worktree, populate the mise-managed .venv
mise run start       # portless origin on :1355 (Django behind it)
mise run bootstrap   # seed a local sphere, admin user, demo event, MCP tokens
```

## Portless

`mise run start` wraps Django with portless. The public origin is
`http://<name>.localhost:1355` (`PORTLESS_URL`, also written onto
`Site.domain` / `ROOT_DOMAIN`). Django still binds an app port behind that
proxy, often not 8000. `mise run start -- --no-portless` is
`http://localhost:8000`.

`:1355` is one listen port for every worktree. A dead Django behind a live
portless proxy 404s every hostname and sets `X-Portless: 1`. Probe
`/healthz/` on the Site domain. Do not kill by process name.

## Claude Code plugins

The `glimpse` skill (GLIMPSE layer rules, referenced from `CLAUDE.md`) and
`issue-maker` (GitHub issues) used to live under `.claude/skills/`; they are
plugins now. Install them once per machine:

```bash
claude plugin marketplace add fancysnake/glimpse-architecture
claude plugin install glimpse@glimpse
claude plugin marketplace add fancysnake/cabinet
claude plugin install issue-maker@cabinet
```

Inside a Claude Code session the same commands work as `/plugin marketplace add`
and `/plugin install`.

## Raylight product design

Optional design canvas for exploring HTML screens and interaction states
before implementation. Follow the [Raylight skill](../.claude/skills/raylight/SKILL.md)
alongside the existing product-design skill.

The remote MCP server is registered in `.mcp.json` (Claude Code) and
`.codex/config.toml` (Codex, trusted projects). No app dependencies, API keys
or environment variables are needed. Approve the project server when your
client prompts, then sign in to Raylight using OAuth:

- Claude Code: open `/mcp`, select `raylight`, and authenticate.
- Codex: from the trusted checkout, run `codex mcp login raylight`;
  verify with `codex mcp list` or `/mcp`. If your client does not load
  project MCP configuration, register it once with
  `codex mcp add raylight --url https://api.raylight.app/mcp`.
- In hosted sessions that cannot authenticate project MCP servers, use the
  client's custom connector settings if available; otherwise use the normal
  product-design workflow.

Open a design project in [Raylight](https://www.raylight.app/product-design)
and keep the browser tab open while the agent works. Smoke check: ask the
agent to call `get_editor_status` and report the connected project, without
changing it. Then try: "Use Raylight to prototype a simpler enrollment flow
with our existing tessera patterns."

Use seeded local data only. Design works without a paid video plan; linked
screen CLI capture/writeback is optional and still described as upcoming
in the [screen documentation](https://www.raylight.app/docs/screens).

## Rituals

`vekna cast` runs cabinet's rituals against this repo. Install vekna once per
user, not per project: every project then talks to the same vekna daemon
version. The rituals come from cabinet, so cabinet goes into vekna's
environment. In `~/.config/mise/config.toml`:

```toml
[tools."pipx:vekna"]
version = "1.3.0"
uvx = false
pipx_args = "--preinstall https://github.com/fancysnake/cabinet/releases/download/v6.0.0/cabinet-6.0.0-py3-none-any.whl"
```

Run `mise install` after the edit. Newer wheels are assets of the
[cabinet releases](https://github.com/fancysnake/cabinet/releases).

The project's settings go in `~/.config/vekna/config.toml`. Change `path` to
your checkout:

```toml
[projects.ludamus]
path = "~/ludamus"

[projects.ludamus.rituals]
modules = ["cabinet.rituals"]

# Only what differs from cabinet's defaults.
[projects.ludamus.cabinet]
remote = "https-origin"
sign_commits = false
review_skill = ".claude/skills/thermo-nuclear-code-quality-review/SKILL.md"
coverage = "mise run diff-cover"

# CI checks the rituals fix, keyed by a prefix of the check name. `test`
# covers test-postgres/-unit/-e2e and the aggregator; `codecov/patch` is red
# on missing patch coverage. `tingle` is left out on purpose: it is
# continue-on-error and never turns the board red.
[projects.ludamus.cabinet.ci.jobs]
checks = {}
frontend-analysis = {}
test = {}
"codecov/patch" = { covering = true }
```

A cast has no terminal for ssh to ask a passphrase on, so the rituals push
over HTTPS with the `gh` credential helper. They use the remote named in
`remote`. A fresh clone has only `origin`, so add it once:

```bash
git remote add https-origin https://github.com/zagrajmy/ludamus.git
```

## MCP tokens (local agents)

`mise run bootstrap` and `mise run mcp-token` write gitignored
`.local/mcp-tokens.json`. That file has a maintainer token for an active
superuser (`admin` if present) and an organizer token for every event.
`--event <slug>` mints one organizer token. Remint after `SECRET_KEY` changes.

```bash
mise run mcp-token
python -c 'import json; print(json.load(open(".local/mcp-tokens.json"))["maintainer"]["token"])'
```

Point an MCP client at the live origin doctor reports. Do not hardcode
`:8000`.

```bash
base="$(mise run control-ludamus -- base-url)"
token="$(python -c 'import json; print(json.load(open(".local/mcp-tokens.json"))["maintainer"]["token"])')"
claude mcp add --transport http zagrajmy "$base/mcp/" \
  --header "Authorization: Bearer $token"
```

Organizer endpoint is `$base/mcp/organizer/` with the matching event token.

## Tags (LFG board)

The board's tags are global. Load the example vocabulary, then edit it in
Django admin under Tags:

```bash
mise run dj import_tags docs/tags.example.csv
```

Columns are `category,name,slug,parent`. `slug` may be empty and is made from
`name`. `parent` is a slug from the same category, listed anywhere in the
file. Re-running the file skips tags that already exist; `--force` updates
their name and parent.

## Logging in locally

Login goes through WorkOS AuthKit. In dev and e2e, `WORKOS_BASE_URL` points
the WorkOS SDK at `scripts/workos_simulator.py`, an offline stand-in on
`:4400` that `mise run start` and `mise run test:e2e` start for you. It needs
no account or network: the login button opens its sign-in form, and any
email signs in (a new one creates an account).

The simulator keeps no state, so parallel worktrees share whichever copy
holds `:4400`. It idles unless `WORKOS_BASE_URL` names a loopback address,
and only redirects back to `localhost` / `*.localhost`.

With a database seeded by `tests/e2e/scripts/bootstrap_data.py`, sign in as
`default@example.com` (the form's default) and the first login links you to
the seeded sphere manager (`auth0|local-manager`). The link works because the
simulator reports the address as verified and that account predates WorkOS.

`/admin/login/` still takes that seed's password logins (`admin` / `admin`,
`e2e-manager` / `e2e-manager-123`).

### Against a real WorkOS staging environment

To test the hosted AuthKit pages themselves:

1. In the WorkOS dashboard, open the **staging** environment (free, separate
   from production) and put its keys in `.env.local`, clearing the simulator:

   ```bash
   WORKOS_BASE_URL=
   WORKOS_API_KEY=sk_test_...
   WORKOS_CLIENT_ID=client_...
   ```

2. Under **Redirects**, add `http://localhost:8000/crowd/auth/do/login/callback`
   (or your portless origin) as a redirect URI, and
   `http://localhost:8000/crowd/auth/do/logout/redirect` as a sign-out
   redirect.

## Authenticated browser checks without a UI login (Playwright storageState)

The e2e harness already wires an authenticated session, a seeded database, and
the server — reuse it instead of hand-rolling cookies:

```bash
mise run test:e2e:prep    # migrate + seed + build client; writes tests/e2e/.auth-state.json
```

`tests/e2e/playwright.config.ts` starts the server itself (`webServer`, with
`reuseExistingServer` off CI) and loads `tests/e2e/.auth-state.json`
(`storageState`) — the `e2e-tester` session. Any Playwright script run under
that config (or pointed at the same `storageState`) is logged in with no WorkOS
round trip. Seeded logins: `e2e-tester` (member), `e2e-manager` (sphere
manager), `admin`.

## Toolchain glossary

The task files (`mise.toml`, `tasks.toml`) lean on a few tools that are easy
to mistake for typos:

- **mise** — tool-version manager and task runner. `mise.toml` pins the
  toolchain (Python, Node, Poetry, hk, …) and holds most tasks; `tasks.toml`
  adds the Django-facing ones. `mise tasks` lists everything.
- **aube / aubr / aubx** — the `@endevco/aube` JS workspace tool, installed
  through mise. `aube install` installs JS deps for the packages listed in
  `aube-workspace.yaml` (the Vite client and the e2e suite; `paranoid: true`
  blocks package build scripts unless allowlisted under `allowBuilds`).
  `aubr` runs `package.json` scripts (`aubr -C src/ludamus/client build`);
  `aubx` executes installed binaries (`aubx agent-browser` powers
  `mise run shots`).
- **varlock** — env loader/validator, a root `package.json` dependency
  wrapped by the root `varlock` script (`varlock run --`). It validates the
  environment against `.env.schema` (decorators such as `@sensitive` and
  `@required=forEnv(production)`) before running the wrapped command; nearly
  every Django task goes through `aubr varlock django-admin …`.
- **hk** — git-hook and linter runner, pinned in `mise.toml` and configured
  in `hk.pkl` (Pkl). `mise run lint:hk` runs `hk check --all`;
  `mise run bootstrap` wires the hooks with `hk install --mise`. Two hooks:
  pre-commit fixes the staged files, and pre-push checks the pushed files
  with the same linters plus mypy and `ts-check`, in under ten seconds. A
  clone made before the pre-push hook existed gets it by running
  `hk install --mise` once more.
