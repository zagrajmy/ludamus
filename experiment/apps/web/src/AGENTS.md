# apps/web/src — page guide

The Django app's pages, rendered per request as static HTML by Effect UI (`effect/ui`) with islands that hydrate only where behaviour needs them. Read `experiment/AGENTS.md` and `experiment/docs/effect-ui-assessment.md` first; this file is the local map.

## Layout

| Path | What lives there |
| --- | --- |
| `client/<page>/flags.ts` | Schema of what the server fills for the page. Plain data, no UI. |
| `client/effect-ui/pages/` | The page views (`<page>.ts`) and the island components they mount. A page is static HTML; an island is an `Html.component` with its own model and messages. |
| `client/effect-ui/kit/` | Shared building blocks: buttons, fields, cards, panel tables, `RawHtml`. |
| `client/effect-ui/shell/` | Frame, navbar, footer, flashes, consent and the shell islands (theme switcher, viewer menus, panel confirm). `islands.ts` names every island slot. |
| `client/effect-ui/entries/` | One browser entry per page family (`about`, `event-page`, `events-feed`, `landing`, `panel`, `propose`, `static`, `task`). Each hydrates its islands with a lazy `import()`. |
| `client/effect-ui/panel/`, `task/` | Commands the islands run: saves, actions, enrollment, offers. Loaded lazily so `rpc.ts` stays out of the eager closure. |
| `client/shell/` | Shell flags and the document title helper. |
| `ui/` | Icons, i18n, theme, paths and small pure helpers shared by browser and server. |
| `server/pages/<page>.ts` | `load<Page>(context)`: an `Effect.fn` returning the page's flags from stores and capabilities. |
| `server/router.ts` | Pathname → loader, status and redirects (`Routed.Page` / `Routed.Redirect`). |
| `server/request-context.ts` | Host → sphere, root sphere, viewer, locale, translator, `now`. |
| `server/effect-ui/` | `page.ts` (the `EffectUiPage` union), `render.ts` (frame, islands, raw HTML, document), `head.ts` (title and `<head>` metadata). |
| `server/negotiation.ts` | Static-miss 404s and `Vary` for `Accept` and `Sec-Fetch-Dest`. |
| `entry.server.ts` | The `fetch` handler `apps/server` loads from `dist/server/fetch.js`. |
| `styles/` | The Django Tailwind theme, copied; `@source` scans `src/**/*.ts`. |
| `../public/static/` | Django's static files, served at `/static/...`. |

Browser code (`client`, `ui`) imports from workspace packages only the contract modules listed in `browserContractModules` (`scripts/oxlint-plugin-boundaries.ts`), `@zagrajmy/capability/rpc-group` and `@zagrajmy/i18n`. Server code may import anything.

## Add a page

1. `client/<page>/flags.ts`: a `Schema.Struct` with exactly what the Django template's context held. Presentation the server can decide (date leaves, cover URLs, counts) is computed in the loader, not the view.
2. `client/effect-ui/pages/<page>.ts`: a static view `(h, flags, translator)`. Where behaviour needs the browser, leave an `IslandSlot(h, name)` and add an island component next to it; name the slot in `shell/islands.ts`.
3. Register the case in `server/effect-ui/page.ts`, give it a title and description in `server/effect-ui/head.ts`, a frame in `render.ts`, and an entry in `entryOf`. New browser entry: add it to `entries` in `vite.config.ts`.
4. `server/pages/<page>.ts` loader, then a branch in `server/router.ts`. Missing objects are `Routed.Page` of `NotFound` with status 404, never the home page. Redirects are `Routed.Redirect`.
5. Tests in `apps/web/test/`: `<page>.effect-ui.scene.test.ts` mounts the component with `HtmlScene.make` and asserts roles, text and `data-*`; `<page>.effect-ui.story.test.ts` drives an island's messages and commands with `Story.make`.

## Raw HTML

Markdown and rich text reach the page through one mechanism: `RawHtml(h, { slot })` renders an empty `data-raw-html` div, `rawFragmentsOf` in `render.ts` (or `proposeRawFragments` for the wizard) supplies the sanitized markup by slot, and `spliceRawHtml` fills it on the server. An island that changes the markup after hydration adds `.onMount(WriteRawHtml({ html }))`.

## Strings

`translator(locale)` from `ui/i18n.ts` (re-exports `@zagrajmy/i18n`). `t(msgid, vars)`, `tc(context, msgid)`, `n(singular, plural, count, { counter: count })` — pass `counter` yourself. Msgids are the English source from the Django templates, byte for byte (`&nbsp;` included).

## Run one spec

```sh
cd experiment
pnpm --filter @zagrajmy/core --filter @zagrajmy/i18n --filter @zagrajmy/database --filter @zagrajmy/auth run build
pnpm --filter @zagrajmy/web exec vite build && pnpm --filter @zagrajmy/server run build
DATABASE_PATH=$PWD/../dev.e2e.sqlite3 SECRET_KEY=e2e-secret-key node --conditions=production apps/server/dist/main.js &
cd ../tests/e2e && E2E_BASE_URL=http://localhost:8000 E2E_SKIP_WEBKIT=1 npx playwright test --project=chromium feed-cards.spec.ts
```

The Playwright config also waits for `http://localhost:8001/`; when the Django privacy server is not needed, anything answering there will do (`python3 -m http.server 8001`). Restart the Node host after every web build: it loads the server bundle once.
