# Agent law for experiment/

This directory is a child project of [rat-stack](https://ratstack.sh). rat-stack's [AGENTS.md](https://ratstack.sh/AGENTS.md) is the law; this file is the day-one replacement of its project-specific sections. For a non-trivial task start with rat-stack's `rat-stack-mode` skill: read the matching playbooks (`add-a-capability`, `add-a-store`, `query-design`, `test-behaviour`, `uncomplect`, `keep-or-cut`) before writing, and report which rules changed which choices. Search them through the `rat-stack` MCP server in the repo's `.mcp.json` or `https://ratstack.sh/llms-full.txt`.

The product rules of Zagrajmy itself (UX, Polish copy, accessibility, the enrollment invariants) stay in the repo root's `CLAUDE.md`, `PRODUCT.md` and `docs/`. The experiment's plan, decisions and conventions are in [PLAN.md](PLAN.md); deviations from rat-stack are logged in [docs/ratstack-conformance.md](docs/ratstack-conformance.md).

## Project law

- One contract, every surface. `defineContract` in `packages/core/src/contracts.ts`, `implement` beside the data it needs, registered once in `capabilities`; a panel write is an `operation` (below), whose `.capability` is registered the same way. `/rpc`, `/api`, `/mcp` are projections from `packages/capability`; no hand-rolled route, tool or RPC.
- Schemas are the contract: input, output and failure are Effect `Schema`; OpenAPI and MCP declarations are derived.
- Django owns the database schema for the whole strangler-fig period (PLAN.md D2). Stores mirror its tables, decode every row, bound every read, and never write outside a capability.
- The Playwright suite in `../tests/e2e` is the acceptance bar and must not be edited to pass. Seed data comes only from `../tests/e2e/scripts`.
- Tests: properties for rules, models for history, Scenes for UI, one example per seam; `it.effect`/`it.layer`, never `Effect.run*` or `ManagedRuntime.make` in a test. Plant a bug before trusting a test.
- No comments in code except `SAFETY:` above a type assertion and a reason after `--` on a directive. Every override names its rule.
- Strings people read go through `@zagrajmy/i18n`; English msgids match `django.po`.

## Bugs found in the Django app

Porting is an audit. When work here shows the Django app is wrong (a rule the port cannot reproduce without reproducing a defect, a differential case that exposes an unhandled input, a query that disagrees with the model), it is not fixed here. Record it in `docs/ratstack-conformance.md` under "Django bugs" with the evidence, and the coordinator spins out a small fix PR against `main` (test first, torment-nexus review, merge on green). Agents report; they do not open those PRs.

## Architecture

- Dependency direction: `apps/server` and `apps/web/src/server` → `packages/{database,auth,i18n}` → `packages/core` → `packages/capability` → Effect. Browser code (`apps/web/src/{client,features,ui}`) imports only `@zagrajmy/core/contracts`, `@zagrajmy/capability/rpc-group` and `@zagrajmy/i18n`.
- Core owns ports (`packages/core/src/ports`), schemas, pure rules and capabilities. `packages/database` and `packages/auth` are adapters.
- Pages: `apps/web/src/client/<page>/` (program) and `apps/web/src/features/<page>/` (view); flags loaders in `apps/web/src/server/pages/`. See PLAN.md "Page architecture".
- Projections are instantiated in one module of `apps/server`.

## The app/ skeleton (new pages go here)

`apps/web/src/app/` replaces the flags → page union → entry → loader chain for the pages it serves (About, events feed, panel venues and tracks). `entry.server.ts` asks its route table first and falls back to the old router.

- One file per page family exports `xRoutes: Route[]`; add them to `routes.ts`. A route is `route({ method, path, respond })` or, in the panel, `panelRoute({ method, nav, path, respond })`, which loads the event, refuses access (sign-in, read-only, none) and gives `respond` a `PanelContext`.
- `respond(context, params, form)` returns an Effect of a `Reply`: `show(doc)`, `redirect(location, notes)`, `notFound`, `pass` (let the old router answer) or `json(body)`. `params` is typed from the path (`:space/` gives `params.space`). The form is parsed only for urlencoded or multipart posts.
- A `Doc` is `Site` or `Panel`; its `view(h, kit)` is a builder view rendered once on the server, never shipped as props. Read data in `respond`, close over it in `view`.
- Interactivity is a keyed island: `kit.mount({ component, from: "venues", key, props })` server-renders the component where it sits; `client.ts` hydrates it from `<from>.island.ts`, whose `islands` record maps component names to `hydrator(component)`. Props carry only what that widget needs.
- A write is one `operation({ name, description, fields, run })` from `packages/core/src/op.ts`, its SQL beside it in `packages/core/src/panel/<family>.ts`. `run(input, { event })` returns `done | invalid | refused | notFound`. Fields with a `label` are form controls; fields without one are hidden keys. The MCP input schema, the parsed input type and the form all come from `fields`; field order is the MCP `required` order, so do not reorder.
- `formRoutes({ op, path, show, keys, load, ... })` gives the GET form and its POST; `actionRoute` a POST that redirects with a flash. `keys` copies URL params into the input; posted fields not in `show` are dropped. A confirm is `ConfirmButton` plus one `Confirm` island per page. CSRF and origin are checked in `web.ts`.
- Scope every request id to the event inside the operation with `inEvent` (`findSpace`, `findTrack`); `test/app-writes.test.ts` posts a foreign id through the route table.
- Unions are plain `{ _tag }` objects matched with `switch` and a `never` default; the Match and tagged-constructor rules are off in `app/` for that.
- `*.island.ts` and `client.ts` count as browser code for the boundary and effect-ui rules; every other `app/` file is server code.

## Effect UI lint rules

`no-redeclare` is off: a schema and its type share a name on purpose (`export const X = Schema...` beside `export type X = typeof X.Type`); the compiler catches real redeclarations (TS2451, TS2300, TS2393) and `no-var` bans the `var` case.

Effect has no official lint rules for `effect/ui`, so `scripts/oxlint-plugin-effect-ui.ts` holds ours, on for `apps/*/src/{client,ui}`. Each rule has passing and failing fixtures in `scripts/oxlint-plugin-effect-ui.test.ts`, run through Oxlint's `RuleTester` by `pnpm test`.

| Rule | Why |
| --- | --- |
| `pure-component-functions` | `init`, `update` and `view` (and any `(h, ...)` view function) read no `window`, `document`, `navigator`, storage or `location`, and call no `Effect.run*`. Effect's `AGENTS.md`: components are "pure `init`, `update` and `view` functions"; the server renders them without a browser. |
| `no-position-key` | No `.key(...)` built from the `map` index. Effect UI docs (`ai-docs/src/90_ui/11_kit`): "Use a stable name, never a list index"; rat-stack's `effect-ui-view-boundaries`. |
| `keyed-list-rows` | An `h.li`/`h.tr` mapped inside a component's `view` carries a key. `View.ts`: unkeyed siblings match by position. Static page views render once and are exempt; a duplicate key throws in dev, so key only by unique values. |
| `no-raw-event-attribute` | No `.attr("onclick", ...)` or `attrs({ onclick })`; use `.on(event, message)`. rat-stack and the Foldkit plugin enforced the same. |
| `no-raw-html-sink` | `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `createContextualFragment`, `setHTMLUnsafe` only in `kit/raw-html.ts` (see `apps/web/src/AGENTS.md`, "Raw HTML"). |
| `textarea-through-kit` | Every textarea is built by `Textarea` in `kit/textarea.ts`. Effect UI 4.2 hydration skips writing a `value` the textarea already shows, then removes the server-rendered text child (the view has no children), and the field's value follows its now-empty default; the kit restores it on mount. |
| `hydrate-decoded-props` | `HtmlHydrate.hydrate` props come from `HtmlHydrate.decodeProps` or `Router.props` (Effect UI hydration guide), never a cast or `JSON.parse`. |
| `lazy-browser-reads` | A browser global passed as an argument to an `Effect.*` or `.pipe` call is read when the Effect is built, before earlier steps run; read it in `Effect.sync`/`Effect.suspend`. `Command.ts`: a body's timing relative to the click matters. |

## Commands

```sh
pnpm install                  # exact pins, lockfile is authoritative
pnpm check                    # typecheck + lint + format
pnpm test                     # vitest across the workspace
pnpm build                    # tsc builds and the vite build
mise run experiment:e2e -- <spec>   # from the repo root
mise run experiment:evals           # from the repo root
```

## Boundaries and sign-off

- Safe: adding a capability and wiring it; new or tightened tests; docs; tightening lint; anything under `evals/`.
- Needs the owner: adding or changing a dependency pin (list every one in the PR), loosening `oxlint.config.ts` or `tsconfig.base.json`, editing the Playwright specs or the Django app, writing to the seeded database outside the app.
- Never: `git --no-verify`, force-pushing, secrets in the tree.
