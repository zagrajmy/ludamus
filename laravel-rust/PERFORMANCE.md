# Django and Rust performance audit

> Historical reference from the two-backend checkout. Use
> [current verification commands](../docs/LOCAL_DEV.md) for Rust.
> Legacy commands require the [0214 checkout].

[0214 checkout]: https://github.com/zagrajmy/ludamus/tree/b44151cbc1d23e31d9c74e3a139bd5f3509c3f13

## What an organizer waits for

I timed the same keyboard actions on Django and on two Rust client builds.
Each number is a median in milliseconds from keydown to the second animation
frame, with the observed range in parentheses. This estimates when the result
becomes visible. It does not measure a hardware display or a completed save.

| Action | Django | Rust main | Combined Rust | Main / combined |
| --- | ---: | ---: | ---: | ---: |
| Open Filters, 30 sessions and 1,000 pending proposals | 1,290 (891–1,646) | 989 (834–1,407) | 151 (143–197) | 6.5× |
| Move a room among nine siblings, 300 spaces total | 326 (261–365) | 699 (563–917) | 103.5 (74–272) | 6.8× |
| Open Host, 2,000 sessions with distinct hosts | 4,032 (3,572–4,210) | 2,262 (1,552–2,440) | 124 (101–200) | 18.2× |

The original Rust venue editor was consistently slower than Django. The
filter ranking reversed between runs. Django was faster on the first pass.
The full Django host page was slow even though its picker already used a
small window. On an isolated control, Django and the new React picker both
opened in about 43 ms. Page size and the surrounding CSS matter.

The combined medians still exceed 100 ms. In particular, one room move took
272 ms. Investigate long frames on a physical phone before treating these
figures as a latency budget. Separate style, layout and paint from scripting
in the trace. The three actions all worked offline after load.

### Repeating the comparison

The source baseline was main at `7294c34fe`. Local servers used copies of
the same SQLite fixture, one English-speaking manager and production Vite
assets. Both Rust pages used the same combined debug server with SSR off,
swapping only the client build. Django used the original views, templates
and client in a local runserver with the built Vite assets. External requests
were blocked. Some ancillary Django assets (including HTMX and placeholder
images) were unavailable. Do not compare startup, network or server speed
using this experiment.

Chromium ran at 390 × 844, reduced motion, 96 MiB V8 old space, with 4×
CPU slowdown and offline mode after load. The first run used combined,
Django, main and the second reversed the order. I discarded the first pair
in each run, pooling two and three measured opens, or four and six moves,
respectively. This is a small sample on a shared machine. Each action checked
the expanded state or the new position. ArrowUp wrapped to position 2,000
on all three host lists. Separate desktop and touch checks exercised
selection, narrowing, deselection and a pick after scrolling halfway down.

Use a local Playwright storage state for a signed-in organizer. Keep it
outside the checkout. Use an event with an open call for proposals and 30
groups of nine rooms, plus a separate event for the large host list.
Substitute the first nested room's accessible name and the local URLs.
The probe reports raw samples and defaults to eight pairs after warmup.

```sh
export STORAGE_STATE=/tmp/organizer.json CHROMIUM=/usr/bin/chromium
node benchmarks/interactions.mjs filters http://localhost:8040/event/ours/
ROOM_HANDLE="Reorder Room 11" node benchmarks/interactions.mjs venues http://localhost:8040/panel/event/ours/venues/
node benchmarks/interactions.mjs hosts http://localhost:8040/event/hosts/
```

## Where the implementations differ

| Surface | Django | Rust and remaining work |
| --- | --- | --- |
| Schedule filters | `session-filters.ts` toggles classes and dialog semantics directly. | `ScheduleControls` now owns disclosure state. Opening it no longer renders the event page. The queue also skips renders on unrelated searches. Check empty results, the clock and bookmark-only filtering separately. |
| Host, category, track and room pickers | `combobox.ts` recycles up to 24 options. | The original picker laid out the entire result set. `Combobox.tsx` now mounts nearby groups and the highlighted group, measures row height and reserves scroll space. It keeps global ARIA positions. Manual screen-reader testing is outstanding. |
| Venue editing | `space-tree.ts` moves siblings around the focused handle. Django bulk-updates programme order. | React isolates the changed sibling list. Shared CSS narrows the selectors invalidated by a move. The server batches order writes under the event lock. Dragging, saving and handling a rejected save have separate costs. |
| Browser styling | Django has its own Tailwind build. A small option pool by itself did not make its large event page fast. | The combined stylesheet narrows group selectors and avoids testing every control against an action row. The timings above include all changes together. Individual PR gains overlap. |
| Feed, guilds and review covers | Server templates emit cards and their media. | The combined client defers distant artwork and keeps first-row dimensions. Check fast scrolling on a cold connection and layout shifts. |
| Organizer filters | `filter-autosubmit.ts` waits 1,000 ms on text edits for forms using it. Django applies proposal field predicates in the ORM. | Facilitator search waits 200 ms and timetable text search 300 ms. Proposal filtering streams answers in batches of 500 field IDs and counts matches by session. This avoids repeated scans but can still read answers for excluded proposals. Compare selective and broad filters against Django before moving more data into the browser. |
| Timetable | The server builds the grid and checks conflicts. | Rust reuses the space list and can include conflicts in a grid refresh. Measure editing under latency, including the fallback against older servers. |
| Bookmarks and rooms | Django listens for bookmark changes and runs its filter pass. | Rust updates the schedule subscription only for the bookmarked view and retains unchanged room measurements. Replay clock transitions and browser history with both filters. |
| Cache behavior | Django's event HTML specifies private caching for 180 seconds and varies on cookies. | The local Rust event response varied on Inertia and lacked that HTML cache directive. The calendar export has its own policy. Compare repeat navigation with personalized data and CSRF rotation before changing cache policy. |
| Bulk writes | Django repositories bulk-create map pages, encounter invitees and session availability. | Rust loops over individual inserts in `event_maps::write_pages`, `encounters/form.rs` and `propose/submit.rs`. Time large submissions with realistic database latency. Preserve order, rollback, file cleanup and invitation semantics. |
| Queue and notifications | Django uses DBOS and commit hooks. | Rust persists jobs in the transaction, then claims due work with leases. The batch bounds the readiness query, adds a PostgreSQL claim index and indexes recent notifications on both engines. Check queue age under worker contention independently of page latency. |
| Imports, staff, board, chat and external services | Django combines ORM reads, background work and provider calls. | The batch reduces repeated party lookups, limits membership checks and omits successful import payloads from logs. Provider response time, retry storms and fan-out remain unmeasured. |

## Coverage and limits

[PARITY.md](PARITY.md) inventories 1,211 ported behaviors, including 399
URL patterns, 353 service methods and 30 scheduled or after-commit paths.
Functional coverage cannot establish performance parity. A source scan for
timers, frame scheduling, observers, request cancellation and memoization
covered 119 Django and 241 Rust client TypeScript files excluding generated
types. The database scan covered 298 Django persistence files and 215 Django
web files. In Rust, a line-based scan of `src/**/*.rs` for direct query calls
inside indented loops flagged 117 sites across 44 files. These include
bounded batches and legitimate writes. Calls through helpers may be missed.
The highest counts were event setup (14), the import engine (11), moderation
decisions, import layout and facilitator merging (7 each). These are review
targets, not measured regressions.

[Earlier server measurements](BENCHMARKS.md#results-at-8-connections)
on PostgreSQL found median signed-in dense event responses of 47 ms in
Rust and 178 ms in Django, and timetable responses of 28.6 and 242 ms
respectively. Those results are from older builds. Exclude the enrollment
POST comparison because the Django run returned unexpected statuses.
The current comparison covers three interactions after load. It leaves
full route-by-route timings, provider calls, admin tools, deletion cascades,
SSR startup, cold caches and real-device testing open.
