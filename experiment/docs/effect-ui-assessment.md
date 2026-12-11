# Effect UI assessment

Written 2026-12-05 against `effect@4.2.0` (which ships `effect/ui`,
`effect/ui/html`, `effect/ui/kit`, `effect/ui/testing`,
`effect/ui/html/testing`, all `@stability unstable`) and the client as it
stands on Foldkit 0.171.1. Sources read: the announcement
(`ui.effect.website/article.md`, 2026-11-26), rat-stack's
`systems/web.md` and `llms.txt`, the `effect/ui` type declarations, and the
guides shipped in `node_modules/effect/ai-docs/src/90_ui/`.

## What Effect UI is, as shipped

- The Elm Architecture again, but per component: `Html.component({ name,
  props, model, message, events, queries }).make({ init, update, view })`.
  Each component has its own Model and Messages; a parent renders a child by
  calling it in its view, `Child(h, { props })`, and the runtime holds the
  child's Model. Children report up through `events` and `$.emit`.
- `update` is an object with one handler per Message tag. A handler returns
  the next Model, or `$.evolve({...})`, optionally chained with `.run(cmd)`
  and `.emit(event)`.
- Views use a chained builder: `h.div.class("x").attr("role", "status")
  .on("click", Msg()).children(...)`. Falsy children are skipped, so
  `cond && h.p...` replaces `cond ? ... : h.empty`.
- Commands are `Command.make(name, { args }, body)` for service-free bodies
  and `Command.Service` for I/O, with `mode` (`concurrent`, `switch`,
  `queue`) and query invalidation. `h.isRunning(Cmd)` replaces Model flags
  for pending work.
- Queries (`Query.Service`, cached, `AsyncResult`), Providers (`shares` /
  `reads`), typed routing (`Route`, `Router`, `BrowserRouter`), server
  rendering and hydration (`HtmlServer`, `HtmlServerHttp`, `HtmlHydrate`,
  `HtmlServerVite.plugin`), code splitting (`Component.lazy`) and a 55-module
  headless kit are in the package.
- Tests: `Story` (update only), `HtmlScene` (view, Commands resolved by hand),
  `HtmlPlay` (mounted tree, real Commands over test Layers, `TestClock`),
  plus `Story.check` / `Story.explore` for generated sequences.
- DevTools are a separate package, `@effect/ui-devtools@4.2.0` on npm.
- The announcement promises Foldkit 0.x users "an upgrade, not a rewrite"
  and an upgrade guide; no guide or codemod ships in `effect@4.2.0` (the only
  Foldkit mentions are the naming rules and `Validation`, "Foldkit's rules").
- rat-stack's own pages disagree with each other: `systems/web.md` says the
  reader site runs Effect UI from snapshot `e2cb60ec`, `llms.txt` says
  rat-stack stays on Foldkit 0.170.0 until Effect UI is on npm with an
  upgrade guide. Since 4.2.0, it is on npm inside `effect`.

## How this client uses Foldkit

Counted in `apps/web/src` and `apps/web/test` (icons excluded).

| Foldkit API                                                                               | Uses                                           | Where                                       |
| ----------------------------------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------- |
| `foldkit/html` builder, `h.Tag([attrs], [children])`                                      | 2,363 attribute calls in `features/` and `ui/` | every view                                  |
| `Command.define`                                                                          | 46                                             | every interactive page                      |
| `Update.Return` / `ReturnWithOutMessage` / `Commands` / `Type`                            | 23                                             | page updates                                |
| `Update.foldChild` + `Command.mapMessage`                                                 | 11 + 12                                        | `client/update.ts`, `client/init.ts`, panel |
| `defineMessageUnion` / `defineTaggedUnion`                                                | 15 / 9                                         | messages, page unions, `FeedItem`           |
| `defineView` + `h.submodel`                                                               | 8 + 9                                          | `features/app.ts`, `ui/modal.ts`            |
| `modifyFields`                                                                            | 11                                             | updates                                     |
| `foldkit/navigation` `load` / `pushUrl` / `replaceUrl`, `UrlRequest`, `Url`               | 8 files                                        | root, panel, propose, accept                |
| `Runtime.makeApplication` + `Runtime.hydrate` with routing                                | 1                                              | `client/entry.ts`                           |
| `Subscription.make` / `persistentEntry`                                                   | 2                                              | `client/subscriptions.ts`                   |
| `Dom.*` (media query and event streams, focus, scroll lock, dialog, scroll after paint)   | 13                                             | shell, event page                           |
| `Mount.define` / `Mount.resolve`                                                          | 1 / 2                                          | propose write-in chips                      |
| `foldkit/file` `File`, `readAsDataUrl`                                                    | 2                                              | panel cover upload                          |
| `@foldkit/ui/dialog`                                                                      | 5 files                                        | `ui/modal.ts`, panel                        |
| `foldkit/scene`, `foldkit/story`                                                          | 7 / 5 test files, ~2,100 lines                 | `apps/web/test`                             |
| `foldkit/experimental/server` `renderToString`, `Rendered`, `Responded`, `renderDocument` | 2 files                                        | `entry.server.ts`, `server/document.ts`     |
| `@foldkit/vite-plugin` (SSR build, `foldkit.build.json`)                                  | 1                                              | `vite.config.ts`                            |
| `@foldkit/oxlint-plugin`                                                                  | config                                         | `oxlint.config.ts`                          |
| `AsyncData`                                                                               | 0                                              | PLAN.md mentions it; nothing uses it        |

## Mapping Foldkit → Effect UI

| Foldkit 0.171                                                                                 | Effect UI (effect 4.2.0)                                                                                            | Kind of change                                                             |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `defineMessageUnion`, `defineTaggedUnion`                                                     | `UiSchema.TaggedEnum` (or plain `Schema.TaggedUnion` for data)                                                      | rename; constructors and `match` read the same                             |
| `Command.define(name, { args, execute, messages })`                                           | `Command.make(name, { args }, body)`; I/O as `Command.Service` + `toLayer`                                          | small rewrite; `messages` list goes away                                   |
| `update(model, msg) => { model, commands }` via `X.match`                                     | `update: { Tag: ($, payload) => $.evolve(...).run(cmd) }`                                                           | mechanical rewrite, shorter                                                |
| `modifyFields(model, { f: () => v })`                                                         | `$.evolve({ f: v })`, `UiStruct.evolve`                                                                             | rename                                                                     |
| Flags copied into the Model (`init(flags)`)                                                   | `props` Schema, read as `$.props` / `h.props`; Model keeps only browser state                                       | simplification                                                             |
| `Update.foldChild`, `Command.mapMessage`, `Got<Page>Message` wrappers, `ReturnWithOutMessage` | child components rendered in the view; `events` + `$.emit` upward                                                   | the root composition files go away                                         |
| `defineView` + `h.submodel`                                                                   | `Html.component` per page / child                                                                                   | rewrite of `features/app.ts`                                               |
| `h.div([h.Class(...), h.OnClick(m)], [...])`                                                  | `h.div.class(...).on("click", m).children(...)`                                                                     | every view line rewritten                                                  |
| `h.empty`                                                                                     | `false` / `null` child                                                                                              | trivial                                                                    |
| `h.Key(k)`                                                                                    | `.key(k)`                                                                                                           | trivial                                                                    |
| `Subscription.make` / `persistentEntry`                                                       | `Subscription.make(key, stream)` in `subscriptions: ({ model }) => [...]`                                           | small                                                                      |
| `Dom.streamFromMediaQuery`, `Dom.streamFromEventFilterMap`                                    | `HtmlSubscription.onMediaQuery`, `onDocument` / `onWindow` / `shortcuts`                                            | rename                                                                     |
| `Dom.focus`, `Dom.scrollIntoViewAfterPaint`                                                   | `HtmlCommand.focus`, `scrollIntoView`, `waitForPaint`                                                               | rename                                                                     |
| `Dom.lockScroll` / `unlockScroll`, `showDialog` / `closeDialog`                               | `effect/ui/kit` `Dialog` (modal, dismissal), `HtmlSubscription.holdModal`                                           | rewrite of `ui/modal.ts`                                                   |
| `@foldkit/ui/dialog` (`Dialog.Model` folded into the page)                                    | `effect/ui/kit` `Dialog` component (owns its state)                                                                 | rewrite; panel Model loses the dialog field                                |
| `Mount.define` / `Mount.resolve`                                                              | `Mount.make` / `Mount.makeStream`                                                                                   | small; the lazy chunk contract of `write-in-fields.spec` must be re-proved |
| `foldkit/file` `readAsDataUrl`                                                                | `HtmlFiles.readAsDataUrl`, `HtmlFiles.pick`                                                                         | rename                                                                     |
| `foldkit/navigation` `load` / `pushUrl` / `replaceUrl`, routing callbacks                     | `Router.push` / `replace` / `Load`, `Route`, `BrowserRouter.layer`                                                  | rewrite of root routing; Django URLs must stay identical                   |
| `Runtime.makeApplication` + `Runtime.hydrate`                                                 | `HtmlHydrate.hydrate` / `BrowserHost.mount`                                                                         | small                                                                      |
| `Server.renderToString` + `Server.Rendered` / `Responded`                                     | `HtmlServer.renderToHtml` / `HtmlServer.Document`, or `HtmlServerHttp.layerHttp` with `Route.redirect` and `status` | rewrite of `entry.server.ts`; keep our router and loaders                  |
| `@foldkit/vite-plugin` SSR build                                                              | `HtmlServerVite.plugin`                                                                                             | swap; `foldkit.build.json` consumer in `apps/server` changes               |
| `foldkit/scene` (`scene(config, given, click, Command.resolve, expect)`)                      | `HtmlScene.make(Component, props).click().resolve().expect()` inside `it.effect`                                    | mechanical rewrite of ~2,100 test lines                                    |
| `foldkit/story`                                                                               | `Story.make(Component, props).given().send().resolve()`                                                             | mechanical                                                                 |
| `@foldkit/oxlint-plugin` rules                                                                | none                                                                                                                | lose `no-raw-dom-event-attributes` and the other Foldkit rules             |

## No equivalent yet, or not verified

- Upgrade guide or codemod from Foldkit: none shipped. Today it is a rewrite
  of every view, not an upgrade.
- Lint: no Effect UI oxlint plugin; the `@foldkit/oxlint-plugin` rules go.
- A whole-app Scene: Foldkit Scenes here drive the root `{ update, view }`
  with a full `Model` (`given(feedModel(...))`). `HtmlScene.make` mounts one
  component with props; shell-plus-page scenes need a root component or a
  Play.
- Redirect status: `HtmlServerHttp` documents 301 for redirected routes;
  Django and the specs use 302 in places. Our own host can keep choosing the
  status if it calls `HtmlServer.renderToHtml` itself instead of
  `layerHttp`. Not tried.
- Server rendering and hydration of this app on `effect/ui`: not tried. The
  proof below runs in `HtmlScene` only.
- Stability: every module is `@stability unstable`; the article calls it a
  public preview and plans to move it into the Effect monorepo in lockstep
  releases.
- Bundle: one client bundle today, 331.8 kB gzip on effect 4.2.0 (326.4 kB
  on 4.0.7). The article's benchmark puts the Effect UI runtime at 52.8 kB
  compressed; `Component.lazy` would let pages split. Not measured here.

## Proof: the events feed on `effect/ui`

`apps/web/src/client/effect-ui/events-feed.ts` (173 lines) and
`apps/web/test/events-feed.effect-ui.scene.test.ts` (52 lines). Not wired
into the server or the client entry.

It sits in `src/client/effect-ui/` instead of `src/client-effect-ui/`: the
`rat-stack-boundaries/no-browser-globals-on-server` rule only allows
`navigator` and `window` under `apps/*/src/client` and `apps/*/src/features`.

What it covers: the feed's Messages, both Commands (`CopyShareLink`,
`WaitBeforeCopyReset`), the full `update`, the announcements section, the
Upcoming / Past headings and grids, and the copy-share-link flow with its
`role="status"` confirmation. What it stubs: the event and encounter cards
are a link and a heading plus the copy button (the real ones are 476 lines in
`ui/feed-card.ts`, built on Foldkit's builder), and the empty state and
Create Encounter button are bare text.

The test is the Foldkit Scene "the organizer copies the share link and sees
it confirmed until the reset", ported to `HtmlScene`: click the share
button, expect exactly `CopyShareLink`, resolve it as succeeded, expect the
status to read "Copied!", resolve `WaitBeforeCopyReset`, expect the status
empty. Planting two bugs (not setting `copiedShareCode`, not clearing it)
fails it each time.

| Part                                                                | Foldkit                   | Effect UI                                         |
| ------------------------------------------------------------------- | ------------------------- | ------------------------------------------------- |
| Program: messages, commands, model, update                          | 97 lines in 4 files       | 67 lines in 1 file (imports included)             |
| Flags Schema                                                        | 21 lines                  | reused as `props`                                 |
| Announcements view                                                  | ~42 lines                 | 34 lines                                          |
| Root wiring (`Got*Message`, `foldChild`, `PageModel`, `h.submodel`) | ~23 references in 5 files | none: a parent renders `EventsFeed(h, { props })` |
| Copy-link Scene test                                                | ~30 lines                 | 52 lines (locators as constants, `it.effect`)     |

Friction, in the order met:

1. It type-checked on the first try. `UiSchema.TaggedEnum` constructors,
   `Command.make` and `$.evolve(...).run(...)` read like Foldkit.
2. The view syntax is the cost. Every `h.tag([attrs], [children])` becomes a
   chain; nothing in `ui/` can be called from an Effect UI view, so pages
   cannot move one at a time without porting `ui/` (3,333 lines plus the
   generated `icons.ts`) first, or running two runtimes side by side
   (`BrowserHost.mount` into a node of the Foldkit page).
3. Schemas that pages share live in Foldkit view modules (`FeedItem` and the
   card Schemas in `ui/feed-card.ts`, built with `foldkit/schema`). The proof
   imports them, which drags Foldkit into the module graph. They belong in a
   view-free module before any port.
4. The guides say I/O belongs in a `Command.Service` so Plays can fake it.
   The clipboard Command stays a `Command.make` over `Effect.tryPromise` to
   match the Foldkit original; a real port would add a clipboard service.
5. Scenes take props, not a whole app Model, so the shared fixtures
   (`feedModel`, `modelFor`) that build the root Model do not carry over.

## Effort estimate per page group

Lines are client program + view today. Days are one engineer with an agent,
including porting that group's Scene and Story tests and running its
Playwright specs; they assume the foundation is done first.

| Group                                                                                                    | Today (program + view)                                          | Notable Foldkit features                                               | Estimate   |
| -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------- | ---------- |
| Foundation: `ui/` kit, shell, navbar, footer, root composition, SSR host, hydration, vite plugin, dialog | 3,333 `ui/` + 798 root + 430 shell + 206 server                 | builder everywhere, `@foldkit/ui/dialog`, `Dom.*`, routing, `Server.*` | 5–7 days   |
| Feed, landing, about, content and not-found pages                                                        | 249 + 584, plus 672 for the static pages (+ 476 cards in `ui/`) | `Command.define`, copy link                                            | 1–2 days   |
| Event page (schedule, filters, combobox, session modal, bookmarks)                                       | 2,371 + 4,406                                                   | `Dom` streams, focus, scroll, modal                                    | 5–6 days   |
| Enrollment (event-page footer, enroll page, offer page)                                                  | 961 + 1,035                                                     | Commands over RPC                                                      | 2–3 days   |
| Proposal wizard                                                                                          | 1,046 + 2,053                                                   | `Mount` (write-in chips chunk), uncontrolled forms, `FormData`         | 3–4 days   |
| Panel (dashboard, CFP, proposals, facilitators, tracks, timetable)                                       | 2,432 + 5,677                                                   | dialogs, `foldkit/file`, navigation                                    | 6–8 days   |
| Accept                                                                                                   | 227 + 529                                                       | navigation, flash cookie                                               | 1 day      |
| Total                                                                                                    | ~27k lines incl. `ui/`                                          |                                                                        | 23–31 days |

## Recommendation

1. Keep Foldkit 0.171.1 for the experiment. Effect 4.2.0 runs under it with
   an explicit peer allowance and every check green; fall back to 4.1.7 if
   the Playwright suite disagrees.
2. Do not start porting now. Effect UI is unstable and ships no upgrade path
   from Foldkit yet; today the move is a rewrite of every view and test
   (23–31 days), which the promised upgrade guide may shrink.
3. Do the cheap preparation now: move page and card Schemas out of
   Foldkit view modules, keep updates pure with named Commands (they port
   nearly 1:1), and keep browser I/O behind services.
4. When Effect UI leaves preview or ships the upgrade guide, port the
   foundation first, then pages from smallest to largest, switching the
   whole client at once rather than running two runtimes.
5. Revisit at the next Effect minor or the first Foldkit upgrade guide,
   whichever comes first; re-measure the proof against it.
