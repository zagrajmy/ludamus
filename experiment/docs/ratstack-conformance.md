# rat-stack conformance log

rat-stack's [AGENTS.md](https://ratstack.sh/AGENTS.md) is the law this
experiment builds against. This file records where code breaks it: the
experiment's own code, and the Django app it rewrites where the rule is one
rat-stack would apply to any product. Each entry names the rule, the place, and
whether it is a deliberate deviation (kept, with the reason) or debt (to fix).
Entries leave this file only when the code changes.

## Deliberate deviations in the experiment

| Rule (source) | Where | Why we deviate |
| --- | --- | --- |
| No hand-rolled routes outside capabilities | Cover image uploads | Not a deviation: `saveProposal` carries the image as a base64 data URL in its JSON input, checked by signature and size in `core/src/panel/uploads.ts` and written by the `MediaStore` port (`database/src/media-store.ts`, under `MEDIA_ROOT`). Cost: ~33% larger request bodies than multipart. |
| Lifecycles are machines: finite modes, retries and cancellation live in XState machines under `createEffectActor` | The enrollment seat lifecycle (waiting → offered → confirmed/expired) is pure functions plus stores, no XState | The slice ports Django's existing decision logic one-to-one so the differential tests hold it to Python. The participation status machine is the natural first XState machine; it is listed as the next step in PLAN.md rather than done here. The enrollment capabilities (`submitEnrollments`, `claimOffer`, `declineOffer`, `expireOffers`) drive the pure decisions directly; `xstate@6.0.0-alpha.71` and `@xstate/effect@1.0.0-alpha.10` are not added yet. |
| Capabilities that change state need a signed-in caller unless the product says otherwise | `expireOffers` is `anonymousSafe` | `/mcp` serves an anonymous caller behind `MCP_TOKEN`, and the sweep only does what the clock already mandates for the current sphere's lapsed offers; it is idempotent. `claimOffer`/`declineOffer`/`readOffer` are anonymous-safe because Django's offer views are login-free (the token is the credential). |
| Strings people read go through `t` in the reader's locale | `EnrollmentNotifier` writes notification titles and mail in the default locale (`pl`) | The notifier port carries no locale and promotion also runs from the sweep, where there is no reader; Django writes in the request's active language. |
| `effect-tsrs --strict --type-check` and the Effect language-service diagnostics fail `check` | `pnpm check` runs plain `tsc --strict` plus oxlint | Not wired yet; `@effect/tsgo` and `@yielded/effect-tsrs` pins are known. The floating-Effect class of bugs is therefore not caught by the fence in this experiment. |
| Deploy with Alchemy to Cloudflare Workers; `Cloudflare.Website.Foldkit` | `apps/server` is a Node host; `apps/infra` is an unexecuted sketch | The acceptance suite needs `localhost:8000` next to a SQLite file (PLAN.md D3). The server entry is the same `fetch.js` a Worker would run. |
| `add-a-store`: schemas, Drizzle migrations and vendor resources travel together | `packages/database` has no migrations; Django owns the schema | PLAN.md D2: one database shared with Django during the strangler-fig period. Stores still decode rows, bound reads and separate invalid input from storage failure. |
| Auth is the Better Auth cartridge providing `CurrentPerson` to RPC | `packages/auth` verifies Django's `sessionid` instead | The Playwright suite signs in with Django session cookies; a second identity store would break the one-database decision. |
| Every finite public page is prerendered (`prerenderPaths`) | Nothing is prerendered | Every page in the slice depends on the request (sphere from Host, viewer from cookie, live seat counts). Content pages (`/about/`, terms, privacy) could be prerendered per sphere; not done. |
| `@foldkit/node` hosts a built Foldkit app | A 60-line host in `apps/server` | `@foldkit/node` 0.2.0 peers on and depends on `@effect/platform-node` ~4.1.0; the workspace runs Effect 4.2.0. Adopting it now would add a second peer allowance and a forced `@effect/platform-node` override for a 60-line saving. |
| Pins and dependency changes need owner sign-off | The experiment adds packages the template does not have (Tailwind, sqlite) | The owner asked for the rewrite; every added pin is listed in the PR summary for sign-off in review. |
| Per-request identity reaches every surface (rat-stack: `CurrentPersonMiddleware` on RPC) | `/mcp` in `apps/server/src/surfaces.ts` | `McpServer.layerHttp` runs tool handlers on its own fiber, without the HTTP request, so `/mcp` serves the sphere of `PUBLIC_ORIGIN` as an anonymous caller behind a static `MCP_TOKEN` bearer. Tools whose contract needs a signed-in user die with `SignInRequired`. Per-token identity (Django's OAuth MCP) is the follow-up. |
| One contract, every surface; no hand-rolled route | `POST /event/<slug>/session/propose/parts/<step>` in `apps/web/src/server/pages/propose.ts`, dispatched from `entry.server.ts` | `write-in-fields.spec` intercepts that exact URL and rewrites its multipart body (`name="session_triggers_custom"`) to prove the server, not the browser, holds the write-in to its cap. The route is a transport adapter only: it decodes `FormData` and calls the `checkProposalStep` capability handler in-process, as page loaders do; the same contract is on `/rpc`, `/api` and `/mcp`. The submit itself goes through `/rpc` (`submitProposal`). |
| Views own no DOM state: forms are Model-controlled | The proposal wizard's step forms are uncontrolled and read with `FormData` when Continue fires; the description `textarea` alone is controlled | Foldkit's `Value`/`Checked` re-assert the Model on every patch, and the write-in chips enhancement (lazy `write-in-chips` chunk, as Django's `write-in-chips.ts`) owns its input: `write-in-fields.spec` aborts that chunk and expects the plain input to keep working, so the enhancement cannot live in `update`. Drafts are still Model state (`detailsDraft`, `personalDraft`); a copy or Undo remounts the form under a new key. |
| No lint directives without a reason; no `document.cookie` (`unicorn/no-document-cookie`) | `apps/web/src/client/propose/command.ts` sets the `flash` cookie before navigating after a submit | `server/flash.ts` renders flashes from that cookie on the next page, as Django's message storage does; the Cookie Store API is not in every browser the suite runs. The directive names the rule and the reason. |

## Dependency pins

Exact pins in every `package.json`; `pnpm-lock.yaml` is authoritative. Changing
one needs the owner (AGENTS.md).

| Package | Pin | Note |
| --- | --- | --- |
| `effect`, `@effect/platform-node`, `@effect/platform-node-shared`, `@effect/platform-browser`, `@effect/sql-sqlite-node`, `@effect/vitest` | 4.2.0 | Above Foldkit's declared peer range, see the peer allowance below. `@effect/platform-node{,-shared}` are also `overrides`, because `@foldkit/vite-plugin` depends on them at `~4.1.0` and would otherwise install a second Effect. |
| `foldkit`, `@foldkit/ui` | 0.171.1 | Peer `effect ~4.1.0`, `@effect/platform-browser ~4.1.0`. |
| `@foldkit/vite-plugin` | 0.29.1 | Unpatched. The 0.28.0 patch (`crypto.randomUUIDv4` → `randomUUIDv4()`) is gone: 0.29 calls `SecureRandom.uuidV4()` from `effect/crypto` itself. |
| `@foldkit/oxlint-plugin` | 0.15.4 | Peer `effect ^4.1.7`. |
| `vite` 8.4.1, `vitest` 5.1.2, `oxlint` and `@oxlint/plugins` 1.96.0, `oxfmt` 0.81.0, `oxlint-tsgolint` 7.0.2009, `turbo` 2.11.13, `tailwindcss` and `@tailwindcss/vite` 4.3.5, `@tailwindcss/typography` 0.5.20, `marked` 18.4.0, `ultracite` 8.3.2, `typescript` 7.0.2 | as listed | Latest on 2026-12-05. |

Peer allowance (deviation): `pnpm-workspace.yaml`
`peerDependencyRules.allowedVersions` lets `foldkit`, `@foldkit/ui` and
`@foldkit/vite-plugin` take `effect` 4.2.0 and `foldkit` take
`@effect/platform-browser` 4.2.0, outside their `~4.1.0` peer range. Evidence it
holds: `tsc` across the workspace, oxlint, every package's tests (the web Scene
and Story tests run Foldkit's update/view/command code on 4.2.0), `pnpm build
--force` (Foldkit SSR build through the vite plugin), and every named import
Foldkit 0.171.1, `@foldkit/ui` and `@foldkit/vite-plugin` take from
`effect`/`@effect/*` (775) resolves in 4.2.0. Not yet evidence: the Playwright
acceptance suite and a browser run, which need the Django-seeded
`dev.e2e.sqlite3`. Drop the allowance when Foldkit declares `~4.2` or the client
moves to `effect/ui`; fall back to 4.1.7 (the allowance and overrides go,
nothing else changes) if the acceptance suite disagrees.

## Effect UI transition

rat-stack's web system now names Effect UI (`effect/ui`, shipped unstable in
Effect 4.2.0) as the successor of Foldkit 0.x. The experiment stays on
Foldkit 0.171.1: Effect UI ships no upgrade guide from Foldkit yet, so moving
today means rewriting every view, the `ui/` kit and ~2,100 lines of Scene and
Story tests, estimated at 23–31 days. A side-by-side proof of the events
feed (`apps/web/src/client/effect-ui/`, not wired in) type-checks and passes
an `HtmlScene` test; its program is about 30% shorter than the Foldkit one.
Recommendation and the full mapping: [effect-ui-assessment.md](effect-ui-assessment.md).
Revisit when Effect UI leaves preview or publishes the Foldkit upgrade guide.

## Debt in the experiment (to fix before the PR leaves draft)

| Rule | Where | Fix |
| --- | --- | --- |
| Strings people read go through `@zagrajmy/i18n` | `packages/core/src/panel/proposals.ts` `announceAcceptance` stores the "Accepted: …" bell title and body in English | Core cannot import i18n; translate in a notifier adapter that receives the msgid, vars and recipient locale (Django translates with the acting manager's language, also wrong). |
| Flash messages survive a redirect | Panel and accept pages set a `flash` cookie in the browser before a full navigation (`client/panel/navigate.ts`); the server renders and clears it | A same-origin cookie written by script carries display text only (escaped on render); move to a signed server-set cookie once capabilities can answer with response headers. |
| Panel features not ported | Bulk actions on the facilitator list and bin render disabled; category Delete on the CFP list renders disabled; facilitator merge, columns, export, history, personal-data fields, proposal session-field editing and time-slot picking are not ported | Port with their capabilities; the routes answer 501 "not ported" meanwhile. |
| `nodeBuiltinImport` diagnostic | `packages/auth/src/django-signing.ts` imports `node:crypto`, `node:zlib`, `node:buffer` | Keep behind a `DjangoSigning` service with a Node Layer, or a targeted `@effect-diagnostics-next-line` with reason. |
| Config is a supplied, validated dependency (`AppConfig`) | `apps/web/src/server/request-context.ts` reads `Config.Int("SITE_ID")` directly | Move `SITE_ID` into `AppConfig` and take it from there. |
| Name the system of record; no duplicate stores for one fact | `packages/database/src/{feed,shell,landing}-store.ts` overlap `EventStore.listForFeed`, `EncounterStore`, `AnnouncementStore` | Consolidate the feed, shell and landing loaders onto the noun stores; delete the three page-shaped stores. |
| The fence: `eslint(no-redeclare)` rejects a schema and its type sharing a name | 426 sites across core, database, web use `export const X = Schema…; export type X = typeof X.Type` | Owner decision: rename schemas the way rat-stack does (`XSchema` + `type X`) or scope the rule off for TS files. Renaming conforms; the rule has no declaration-merge option. |
| Raw DOM event attributes bypass the runtime (`foldkit/no-raw-dom-event-attributes`) | `apps/web/src/ui/avatar.ts` renders `onerror` on avatar images so a broken image hides even before hydration | Owner decision: port Django's document-level error listener and sweep into the client entry (changes when a failed image hides), or keep the attribute with a reasoned directive. The one lint finding left besides `no-redeclare`. |
| `Got*` wrappers carry `Child.Message` | Each page's `message.ts` exports its union under its own name and again as `Message` so `client/message.ts` can import the namespace | Rename the unions to `Message` and switch every page to namespace imports; the alias export is the cheap half of that rename. |

## Rules the Django app breaks (would apply to any product)

Observed while porting; not changed here.

| Rule | Where in `src/ludamus` | Note |
| --- | --- | --- |
| No comments: names, types and tests carry the meaning | Throughout (`CLAUDE.md` allows `NOTE:`/`SAFETY:`/`HACK:`/`TODO:` prefixes; many templates and views carry narrative comments) | A policy difference, not a defect; the repo's own rule already limits comments to what code cannot express. |
| Errors are part of the interface: name the failure and fail at the boundary | `adapters/web/django/views.py` enrollment flow reports overflow through flash messages built inside the view | The rewrite moves these to `Schema.TaggedError`s returned by the capability and rendered by the view. |
| One capability, every surface: the MCP server projects the same handlers as the UI | `gates/mcp` hand-writes MCP tools beside the views they mirror | In the experiment `/mcp`, `/api` and `/rpc` project one `capabilities` tuple. |
| Lifecycles are machines | `SessionParticipation.status` transitions are spread over `views.py`, `mills/enrollment.py` and sweeps | Same remark as the experiment's deviation above; the Bend models in `formal/enrollment` are the current substitute. |
| Errors are part of the interface; keep boundary words honest | `links/db/django/models.py` `conflicted_user_ids` (line 1245) | The query matches another session whose start or end falls inside this one, so a confirmed seat in a session that wholly contains this one (starts before, ends after) is not a conflict, while `AgendaItem.overlaps_with` says it is. The comment above the query claims it never misses a genuine conflict. Found by the TypeScript port's property tests; confirmed by reading the query, not yet reproduced against Django. |
| Failures keep their meaning: a decode failure is a typed refusal, not a 500 | `pacts/durations.py` duration parsing on import review | `str.isdigit()` accepts superscript digits such as `²`, then `int()` raises a plain `ValueError` the review view does not catch. Found while porting; not reproduced in the browser. |
| Bound every read | Several list views page in Python after an unbounded query (checked: proposals and facilitators panel lists) | Worth confirming per view before acting; noted from reading the repositories, not measured. |

## Django bugs found here → offshoot PRs

Every defect in the Django app that this work uncovers gets its own small PR
against `main`, test first, reviewed with torment-nexus and merged on green.

| Bug | Found by | Offshoot PR |
| --- | --- | --- |
| `conflicted_user_ids` misses a session that wholly contains the candidate | enrollment port property tests | merged: #1647 (also fixed `AgendaItem.overlaps_with`, which missed the containing case, and bounded the import row index) |
| Duration parser accepts `isdigit()` characters `int()` rejects, so `²` becomes a 500 on import review | differential export of `pacts/durations.py` | merged: #1647 |
| Promotion charges a pass for a waiter already seated in the event (documented open finding, reproduced by the port as an expected failure) | VERIFICATION.md open finding; `enrollment/` port | merged: #1644 |
| Offered/held seat passes the conflict check; two enrolls double-book; allowance race (documented open findings) | VERIFICATION.md; `enrollment/README.md` | merged: #1648 (plan 021, `plans/021-enrollment-row-locking.md`: session row then user rows locked in pk order, conflicts recheck under the locks, Bend laws updated, Postgres race tests) |
| `audit-deps` red on `main`: pyasn1 0.6.4 and follow-redirects 1.16.1 advisories | CI of the fix PRs | merged: #1645 |
