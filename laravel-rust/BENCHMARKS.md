# Benchmarks

> Historical reference from the two-backend checkout. Use
> [current verification commands](../docs/LOCAL_DEV.md) for Rust.
> Legacy commands require the [0214 checkout].

[0214 checkout]: https://github.com/zagrajmy/ludamus/tree/b44151cbc1d23e31d9c74e3a139bd5f3509c3f13

Measured on 2026-12-14 (UTC) on one shared machine. "Before" is commit
`0ad893a92`, "after" is `1582d84db`, the one change between them that
touches speed (see [What changed](#what-changed)). Every number here comes
from `benchmarks/results.json`; the tables are medians of the rounds (three
before, five after and for Django) with the minimum and maximum in
brackets. Where the spread is wide, believe the spread, not the median.

The code review fixes were measured again on 2026-12-19; see
[Re-run after the review fixes](#re-run-after-the-review-fixes-2026-12-19).

## Machine

- 4 vCPU (Intel Xeon @ 2.30 GHz, model not exposed), 16 GB RAM, Linux
  6.18, local disk, no network between the load generator and the servers.
- PostgreSQL 16.15 on the same machine, default settings.
- Rust 1.100.1, release build with cargo (`cargo build --release --locked`),
  not flint. SSR sidecar on Node 26.13.1 (Inertia's cluster mode, one
  worker per CPU). Load generator on Node 22.23.5.
- Django on Python 3.14.10 under gunicorn 27.0.1 with the flags of the
  production image (`docker/mise.toml`: `--workers 4 --threads 2
  --worker-class gthread --keep-alive 190`) but no access log,
  `DEBUG=False`, on PostgreSQL.
- The machine was shared with another agent that runs builds, servers and
  test suites. Each unit waited until the one-minute load average was under
  1.5, but the other agent's work could still start mid-unit. Every row in
  `results.json` keeps the one-minute load read right after its
  measurement (`load1`); our own server and load generator are part of it.

The load figures are high because our own run makes them so: at 64
connections the server, its four SSR workers, PostgreSQL and the load
generator share four cores. Median `load1` per column: before 7.3 (SQLite)
and 7.4 (PostgreSQL), with the worst readings near 40 while session
clean-up stalled the server; before on the analysed database 8.1; after 6.1
and 5.8; Django 4.1 and 4.4. The other agent was compiling Rust during at
least one "after" unit. Spreads are wide (often 1.5 to 2 times between the
slowest and fastest round), so the "after" columns have five rounds, not
three: two more were run once the first three showed the spread. "Before"
has three.

## Method

`benchmarks/run.sh seed` builds the data with Django's own end-to-end
preparation (`scripts/reseed.sh`), once for SQLite and once for
PostgreSQL, then runs `VACUUM ANALYZE` on the PostgreSQL copy: a production
database has planner statistics and a fresh seed has none (see
[Planner statistics](#planner-statistics)). `benchmarks/run.sh measure`
runs the rounds; `benchmarks/bench.mjs` is one unit: one server, every route,
1, 8 and 64 connections.

- Each unit starts its server on a fresh copy of the seed (a new SQLite file,
  or a PostgreSQL database cloned from a template), so writes from one unit
  never reach the next.
- The server order turns each round, so a slow stretch of the machine falls
  on a different server each time.
- Per route and connection count: 20 warm-up requests, then 5 seconds of a
  closed loop (each connection sends its next request when the last one
  answers) over HTTP/1.1 keep-alive. Every response is checked for its
  expected status; MCP answers must also carry `"isError": false`.
- Signed-in routes use the session cookies the seed's sign-in saved. The
  enrolment POST takes the CSRF token from the session page first, then
  alternates enrolling and cancelling one user.
- rps is answered requests over the 5 seconds. p50/p95/p99 are over every
  request of the unit. RSS is the peak resident memory of the whole process
  tree (Rust plus the SSR sidecar, or the gunicorn master plus its workers),
  sampled every 250 ms. CPU is the tree's user plus system time per request.
- Cold start is from spawning the server to the first `200` from
  `/healthz/`; the SSR sidecar is timed separately, to its first answer.
- Rust runs with the production image's `SESSION_DRIVER=file`
  (`docker/rust.Dockerfile`), SSR on, and `LOG_LEVEL=info`: one wide event
  per request, which is where the query counts and database time per route
  below come from. With `LOG_LEVEL=warn` the numbers did not move beyond
  their spread.

Routes (`bench.mjs` lists the exact paths):

| Name | Request |
| --- | --- |
| feed | `GET /` on the sphere host: the events feed |
| event-3 | `GET` an event page with three sessions |
| event-dense | `GET` the densest seeded event (Kapitularz 2025) |
| session | `GET` a session's enrolment page |
| enroll-post | `POST` the enrolment form (enrol, then cancel) |
| panel-facilitators | `GET` the panel's facilitators list |
| timetable | `GET` the panel timetable of the dense event |
| proposals | `GET` the panel proposals list of the dense event |
| board | `GET /board/`, the notice board |
| profile | `GET /crowd/profile/` |
| mcp-read | `POST /mcp/organizer/`, `tools/call get_event` |
| mcp-write | `POST /mcp/organizer/`, `tools/call update_event` |
| healthz | `GET /healthz/` |

`:user` and `:manager` mark a signed-in participant and a signed-in
organiser. Pages that render the same for everyone are measured anonymous
only.

To repeat: start PostgreSQL, build the release binary and the SSR bundle
(`npm run build` in `laravel-rust/`), then from the repository root

```sh
bash laravel-rust/benchmarks/run.sh seed
bash laravel-rust/benchmarks/run.sh measure after after.jsonl 3 \
  "rust-sqlite rust-pg django-pg"
node laravel-rust/benchmarks/summarize.mjs after.jsonl
node laravel-rust/benchmarks/results.mjs results.json after.jsonl
```

`results.json` labels each row `before`, `before-analyzed` or `after`, with
the commit of the binary measured. Django's code is the same in all of them:
its `before` rows ran on the unanalysed database, its `after` rows on the
analysed one. `wide_events` holds Rust's median query count, database time
and handler time per path and unit, over all three connection counts.

### How this differs from the earlier benchmark

An earlier benchmark script measured the slice before. This round keeps its
idea (closed loop, keep-alive, warm-up, several rounds)
and changes:

- Django runs on PostgreSQL with production flags and `IN_TESTS=False`;
  the earlier run used SQLite with the test-time query checks on.
- Routes added: enrolment POST, panel facilitators, timetable, proposals,
  notice board, profile, MCP read and write, health check.
- 5 seconds per measurement instead of 8, to fit 13 routes at three
  connection counts into a quiet window.
- The file session driver as in production; the earlier run used the
  harness default.
- PostgreSQL analysed before measuring.

## What changed

### Session files swept on a tick (`1582d84db`)

The production image stores sessions as files (`SESSION_DRIVER=file`).
Laravel's lottery cleaned them up inside the request that won it, about
two requests in a hundred: it read the metadata of every file in the
directory before answering. Each request without a session cookie, the
health check and every MCP call among them, also left a new file. After
about 25,000 files one clean-up took 1.2 s, and every route had
second-long stalls at p99, `/healthz/` included (60 s at p99 under 64
connections).

Now a background tick deletes expired session files every five minutes on
a blocking thread, the lottery never wins, and `/healthz/`, `/mcp/` and
`/mcp/organizer/` start no session (a Bearer call never sends the cookie
back, and Django's health check starts none either). Behaviour is
unchanged: sessions still expire after their lifetime, and the end-to-end
specs for MCP tokens, MCP OAuth and enrolment pass on both databases.

Its effect is the "before" against "after" columns. At 8 connections on
SQLite, where nothing else changed: p99 fell from 0.4 to 6 s to 2 to
130 ms on every route; throughput rose from 228 to 792 requests per second
on the three-session event page, from 64 to about 15,000 on `/healthz/`,
and from 99 to 158 on the dense event page, which is bound by rendering
rather than by the stalls. The p50 of most routes moved within its spread,
except the dense page, whose p50 rose on SQLite (30 to 47 ms) and stayed
on PostgreSQL; its rounds range from 27 to 66 ms after the change, and the
slow ones coincide with the other agent's builds.

### Planner statistics

Not a code change. A freshly seeded PostgreSQL database has no planner
statistics until autovacuum gets to it, and the timetable's join of
`session_facilitators` was planned for one row: 5 to 7 ms per query, 0.24 ms
after `VACUUM ANALYZE`. The "PG before, analysed" column is the "before" binary
on the analysed database: the timetable's p50 at one connection went from 19.6
to 11.2 ms, and at 8 connections the facilitators list went from 102 to 170
requests per second, beyond its spread; the other routes, the timetable's
throughput among them, moved within it. Production has statistics, so every
"after" column, and the Django column, is measured on the analysed database.
Django was also measured on the unanalysed one ("before" rows in
`results.json`); its medians moved both ways (the three-session event 103 to 61
requests per second, the facilitators list 46 to 77) with overlapping ranges, so
they show no effect either way.

### Tried, no measurable effect, not changed

Measured on PostgreSQL at 8 and 64 connections, two rounds each, on the
three-session event page, the timetable and an MCP read:

- A pool of 20 database connections instead of 10: no difference; 4 was
  slightly slower.
- `LOG_LEVEL=warn` instead of `info` (no wide event per request): no
  difference.

## Results at 8 connections

"SQLite" and "PG" are the Rust server on each database. "Before" is
`0ad893a92`, "after" is `1582d84db`; "PG before, analysed" is the before
binary on the analysed database, which isolates the planner statistics
from the session change. Django is measured on the analysed database.
"Unexpected" counts responses with another status than the route expects;
see [Not measured](#not-measured) for the enrolment POST.

Requests per second at 8 connections, median of rounds (min–max):

| Route | SQLite before | SQLite after | PG before | PG before, analysed | PG after | Django PG |
| --- | --- | --- | --- | --- | --- | --- |
| feed | 558 (544–669) | 1316 (864–1590) | 514 (500–563) | 484 (358–646) | 1037 (649–1271) | 151 (122–207) |
| event-3 | 228 (219–258) | 792 (515–890) | 225 (186–249) | 259 (237–268) | 627 (503–731) | 61 (49–111) |
| event-3:user | 141 (135–160) | 623 (380–751) | 160 (106–195) | 192 (174–212) | 429 (411–489) | 34 (18–57) |
| event-dense | 99 (91–104) | 158 (113–271) | 85 (83–116) | 99 (94–103) | 170 (129–215) | 41 (36–57) |
| event-dense:user | 78 (48–82) | 128 (99–156) | 74 (64–89) | 112 (97–116) | 165 (105–175) | 37 (26–43) |
| session:user | 157 (131–163) | 996 (553–1137) | 138 (117–144) | 117 (94–194) | 611 (472–702) | 55 (34–80) |
| enroll-post:user | 123 (119–172) | 560 (505–698) | 113 (85–141) | 159 (127–161) | 482 (396–518) | 49 (45–62) (665 unexpected) |
| panel-facilitators:manager | 102 (100–132) | 697 (431–801) | 102 (83–115) | 170 (121–181) | 490 (308–566) | 77 (48–85) |
| timetable:manager | 76 (76–128) | 372 (268–480) | 68 (64–97) | 91 (80–101) | 264 (201–363) | 36 (20–50) |
| proposals:manager | 103 (42–109) | 831 (495–970) | 127 (98–157) | 116 (94–119) | 556 (425–663) | 67 (35–86) |
| board | 108 (90–139) | 1703 (813–2062) | 132 (111–157) | 109 (86–115) | 1314 (1160–1594) | 302 (193–351) |
| board:user | 61 (55–73) | 1121 (748–1210) | 126 (77–158) | 84 (68–146) | 659 (437–824) | 120 (93–168) |
| profile:user | 87 (80–90) | 1002 (480–1174) | 77 (54–86) | 100 (80–127) | 659 (526–774) | 123 (94–133) |
| mcp-read | 82 (42–87) | 4727 (2093–6147) | 88 (45–135) | 56 (56–90) | 3487 (2097–4035) | 313 (225–409) |
| mcp-write | 46 (38–56) | 1264 (611–1529) | 67 (37–97) | 83 (38–123) | 1738 (932–1822) | 165 (33–251) |
| healthz | 64 (43–103) | 15035 (11390–16177) | 44 (41–78) | 99 (90–113) | 16760 (10190–18379) | 2499 (2002–3363) |

Latency at 8 connections, p50 / p95 / p99 in ms, median of rounds:

| Route | SQLite before | SQLite after | PG before | PG before, analysed | PG after | Django PG |
| --- | --- | --- | --- | --- | --- | --- |
| feed | 4.8 / 8.8 / 369 | 5.5 / 10.2 / 14.0 | 6.9 / 12.8 / 362 | 7.2 / 13.3 / 389 | 7.2 / 11.5 / 14.9 | 35.5 / 105 / 129 |
| event-3 | 8.8 / 15.8 / 1206 | 9.5 / 14.7 / 18.4 | 13.2 / 23.8 / 967 | 9.7 / 21.3 / 927 | 12.0 / 19.4 / 24.4 | 113 / 240 / 352 |
| event-3:user | 14.0 / 24.7 / 1759 | 12.5 / 18.5 / 22.5 | 16.7 / 31.7 / 1349 | 15.2 / 28.1 / 1276 | 18.0 / 26.4 / 31.5 | 233 / 467 / 504 |
| event-dense | 29.8 / 54.9 / 2247 | 47.0 / 84.2 / 103 | 40.3 / 63.2 / 1771 | 34.4 / 61.8 / 1892 | 44.8 / 82.6 / 102 | 134 / 371 / 471 |
| event-dense:user | 37.5 / 62.7 / 2415 | 54.0 / 106 / 127 | 48.6 / 72.8 / 2101 | 43.2 / 66.3 / 1618 | 47.0 / 69.7 / 85.8 | 178 / 441 / 502 |
| session:user | 8.6 / 13.9 / 2476 | 7.7 / 12.0 / 14.6 | 14.5 / 27.5 / 2119 | 11.9 / 27.5 / 1819 | 12.7 / 18.5 / 22.0 | 130 / 219 / 259 |
| enroll-post:user | 9.5 / 26.6 / 2406 | 7.4 / 41.9 / 133 | 15.0 / 31.3 / 1943 | 14.5 / 27.9 / 1924 | 15.6 / 25.4 / 30.9 | 160 / 272 / 350 |
| panel-facilitators:manager | 11.6 / 24.6 / 3190 | 11.0 / 17.7 / 22.3 | 16.6 / 33.4 / 2428 | 15.0 / 24.4 / 2235 | 15.2 / 26.3 / 33.6 | 72.0 / 200 / 274 |
| timetable:manager | 16.4 / 29.8 / 2824 | 20.8 / 30.7 / 36.3 | 37.0 / 74.4 / 2585 | 25.1 / 43.2 / 2655 | 28.6 / 46.4 / 58.5 | 242 / 415 / 452 |
| proposals:manager | 11.6 / 21.0 / 3689 | 9.3 / 14.1 / 17.2 | 13.9 / 24.1 / 2615 | 13.4 / 23.4 / 2691 | 13.9 / 20.9 / 24.7 | 72.7 / 222 / 241 |
| board | 6.5 / 12.7 / 2788 | 4.5 / 7.1 / 8.7 | 5.9 / 9.4 / 2998 | 5.3 / 11.3 / 3237 | 5.8 / 9.3 / 11.4 | 20.4 / 49.5 / 70.4 |
| board:user | 8.9 / 17.2 / 4769 | 6.9 / 10.7 / 12.9 | 9.8 / 16.6 / 2650 | 8.9 / 15.8 / 3144 | 11.7 / 18.7 / 21.7 | 56.2 / 112 / 125 |
| profile:user | 13.1 / 31.9 / 4000 | 7.6 / 12.2 / 15.3 | 13.2 / 26.5 / 4283 | 12.6 / 26.9 / 3281 | 11.8 / 17.9 / 21.6 | 57.7 / 124 / 141 |
| mcp-read | 3.0 / 5.9 / 4882 | 1.5 / 3.0 / 4.2 | 3.7 / 7.5 / 4536 | 3.1 / 7.6 / 4261 | 2.1 / 3.8 / 5.0 | 20.6 / 51.9 / 61.0 |
| mcp-write | 3.9 / 21.1 / 6158 | 2.6 / 20.6 / 80.6 | 5.7 / 10.4 / 5216 | 6.6 / 13.8 / 3933 | 4.4 / 7.0 / 8.9 | 44.8 / 79.8 / 94.1 |
| healthz | 1.4 / 2.8 / 6026 | 0.5 / 1.1 / 1.8 | 1.6 / 4.3 / 6071 | 1.5 / 4.2 / 4488 | 0.4 / 1.0 / 1.6 | 2.4 / 7.1 / 9.3 |

## Results at 1 and 64 connections

Same columns as above.

Requests per second at 1 connection, median of rounds (min–max):

| Route | SQLite before | SQLite after | PG before | PG before, analysed | PG after | Django PG |
| --- | --- | --- | --- | --- | --- | --- |
| feed | 266 (239–292) | 391 (272–462) | 242 (227–263) | 264 (234–279) | 293 (274–363) | 63 (41–65) |
| event-3 | 59 (48–69) | 229 (217–264) | 75 (71–83) | 92 (77–93) | 188 (183–216) | 30 (26–34) |
| event-3:user | 60 (54–63) | 178 (142–189) | 47 (37–71) | 46 (38–65) | 137 (125–166) | 14 (13–19) |
| event-dense | 38 (14–41) | 63 (58–87) | 20 (20–30) | 33 (24–35) | 54 (49–65) | 19 (16–22) |
| event-dense:user | 26 (20–33) | 57 (50–69) | 27 (24–33) | 22 (22–27) | 46 (36–53) | 13 (12–13) |
| session:user | 60 (29–69) | 267 (227–325) | 36 (13–41) | 50 (47–51) | 190 (179–205) | 21 (20–25) |
| enroll-post:user | 30 (14–37) | 288 (249–326) | 32 (21–43) | 45 (27–68) | 200 (168–254) | 18 (14–22) |
| panel-facilitators:manager | 28 (24–36) | 222 (184–266) | 29 (13–48) | 45 (43–89) | 169 (126–204) | 26 (22–26) |
| timetable:manager | 23 (20–41) | 137 (105–147) | 26 (26–41) | 30 (19–54) | 92 (78–109) | 14 (11–15) |
| proposals:manager | 19 (12–30) | 210 (189–241) | 23 (17–38) | 29 (21–38) | 196 (174–202) | 25 (19–29) |
| board | 15 (14–35) | 424 (333–535) | 43 (32–99) | 39 (16–55) | 398 (312–464) | 86 (66–111) |
| board:user | 25 (12–28) | 293 (231–321) | 31 (15–36) | 41 (29–42) | 250 (207–329) | 45 (42–65) |
| profile:user | 20 (9–69) | 248 (188–316) | 22 (18–40) | 43 (28–62) | 237 (227–319) | 44 (39–47) |
| mcp-read | 23 (8–48) | 1155 (809–1649) | 22 (16–42) | 18 (16–33) | 958 (723–1126) | 105 (90–127) |
| mcp-write | 23 (11–49) | 633 (454–900) | 25 (23–39) | 21 (19–29) | 493 (460–692) | 77 (15–93) |
| healthz | 19 (9–24) | 4483 (2929–6014) | 14 (13–20) | 28 (17–39) | 4885 (3978–5390) | 821 (811–1167) |

Latency at 1 connection, p50 / p95 / p99 in ms, median of rounds:

| Route | SQLite before | SQLite after | PG before | PG before, analysed | PG after | Django PG |
| --- | --- | --- | --- | --- | --- | --- |
| feed | 3.0 / 3.7 / 40.5 | 2.3 / 3.5 / 5.3 | 3.4 / 4.6 / 22.3 | 3.1 / 5.1 / 26.3 | 3.0 / 4.3 / 5.3 | 15.2 / 21.7 / 27.3 |
| event-3 | 4.7 / 6.8 / 429 | 4.3 / 5.6 / 7.1 | 5.6 / 8.2 / 393 | 5.5 / 7.7 / 355 | 5.0 / 7.1 / 8.4 | 30.9 / 46.8 / 57.2 |
| event-3:user | 6.3 / 8.9 / 657 | 5.5 / 7.0 / 9.1 | 8.4 / 12.9 / 609 | 7.7 / 10.5 / 547 | 7.0 / 9.6 / 12.5 | 70.2 / 90.3 / 110 |
| event-dense | 15.5 / 20.1 / 804 | 15.5 / 19.4 / 24.5 | 16.9 / 26.1 / 708 | 16.7 / 25.7 / 702 | 17.9 / 23.4 / 26.5 | 50.9 / 78.3 / 102 |
| event-dense:user | 19.5 / 26.7 / 965 | 16.8 / 21.6 / 30.1 | 21.3 / 28.0 / 799 | 22.0 / 30.1 / 831 | 21.2 / 29.3 / 31.2 | 74.9 / 97.4 / 106 |
| session:user | 3.9 / 5.6 / 918 | 3.7 / 5.0 / 6.9 | 5.2 / 9.1 / 948 | 5.3 / 7.7 / 851 | 5.1 / 7.0 / 8.7 | 45.6 / 60.7 / 67.0 |
| enroll-post:user | 4.0 / 6.1 / 1188 | 3.3 / 4.4 / 5.9 | 5.3 / 9.7 / 987 | 4.9 / 7.1 / 915 | 4.8 / 6.4 / 7.8 | 51.5 / 68.6 / 83.1 |
| panel-facilitators:manager | 5.9 / 9.1 / 1110 | 4.4 / 5.5 / 7.8 | 6.3 / 10.8 / 974 | 5.2 / 8.2 / 846 | 5.7 / 7.7 / 9.5 | 37.3 / 54.8 / 66.0 |
| timetable:manager | 7.8 / 11.7 / 1404 | 7.1 / 9.2 / 11.7 | 19.6 / 27.9 / 1137 | 11.2 / 15.4 / 1201 | 10.6 / 14.7 / 19.3 | 66.5 / 96.6 / 107 |
| proposals:manager | 6.2 / 8.1 / 1837 | 4.5 / 6.1 / 7.8 | 5.8 / 10.9 / 1156 | 5.5 / 8.3 / 1199 | 4.9 / 6.9 / 8.4 | 38.4 / 50.5 / 54.6 |
| board | 2.7 / 4.2 / 1636 | 2.1 / 3.3 / 4.1 | 3.2 / 4.8 / 1169 | 2.4 / 4.0 / 1329 | 2.3 / 3.5 / 4.4 | 12.1 / 16.0 / 19.2 |
| board:user | 4.3 / 5.4 / 1982 | 3.1 / 4.5 / 6.4 | 4.0 / 6.0 / 1525 | 3.4 / 5.1 / 1340 | 3.8 / 4.9 / 6.3 | 21.5 / 31.5 / 35.5 |
| profile:user | 4.8 / 8.3 / 96.7 | 3.9 / 4.9 / 6.2 | 4.1 / 9.2 / 1406 | 4.0 / 6.9 / 1030 | 4.0 / 5.8 / 7.4 | 22.4 / 29.6 / 38.9 |
| mcp-read | 1.3 / 1.9 / 2071 | 0.8 / 1.1 / 1.6 | 1.8 / 2.3 / 1828 | 1.5 / 2.7 / 2063 | 1.0 / 1.5 / 2.0 | 8.9 / 12.8 / 17.5 |
| mcp-write | 2.3 / 3.1 / 2715 | 1.4 / 2.2 / 3.3 | 2.4 / 3.7 / 1864 | 2.4 / 3.5 / 1997 | 1.9 / 3.0 / 4.3 | 12.3 / 17.4 / 21.7 |
| healthz | 0.7 / 1.1 / 2433 | 0.2 / 0.4 / 0.5 | 1.0 / 1.4 / 2278 | 0.5 / 1.0 / 1865 | 0.2 / 0.3 / 0.5 | 1.1 / 1.9 / 2.8 |

Requests per second at 64 connections, median of rounds (min–max):

| Route | SQLite before | SQLite after | PG before | PG before, analysed | PG after | Django PG |
| --- | --- | --- | --- | --- | --- | --- |
| feed | 285 (279–359) | 1781 (1027–1786) | 364 (348–374) | 314 (287–382) | 1203 (697–1369) | 153 (113–216) |
| event-3 | 183 (179–225) | 894 (493–987) | 168 (150–169) | 207 (205–253) | 692 (576–830) | 60 (49–85) |
| event-3:user | 140 (115–155) | 662 (331–841) | 141 (139–221) | 178 (141–187) | 398 (362–511) | 33 (20–45) |
| event-dense | 91 (77–109) | 161 (104–282) | 97 (96–116) | 124 (89–144) | 198 (126–221) | 42 (40–50) |
| event-dense:user | 83 (59–97) | 141 (90–237) | 92 (56–92) | 79 (78–105) | 167 (109–174) | 39 (23–46) |
| session:user | 124 (123–145) | 917 (548–1139) | 113 (100–121) | 129 (122–142) | 643 (462–695) | 58 (41–66) |
| enroll-post:user | 130 (101–170) | 594 (528–705) | 143 (140–157) | 187 (107–222) | 430 (85–518) | 40 (38–65) (870 unexpected) |
| panel-facilitators:manager | 102 (86–153) | 826 (454–908) | 122 (107–143) | 134 (103–156) | 422 (369–608) | 74 (36–81) |
| timetable:manager | 73 (69–138) | 437 (246–521) | 89 (68–94) | 97 (93–115) | 323 (245–403) | 31 (16–48) |
| proposals:manager | 93 (61–147) | 887 (535–1106) | 110 (89–135) | 107 (96–129) | 572 (434–700) | 78 (37–87) |
| board | 77 (58–88) | 2059 (1077–2315) | 96 (95–103) | 118 (102–122) | 1369 (1226–1819) | 237 (199–344) |
| board:user | 76 (56–89) | 1144 (721–1588) | 77 (68–151) | 128 (87–136) | 741 (471–949) | 139 (110–156) |
| profile:user | 64 (61–68) | 971 (449–1132) | 82 (63–91) | 104 (88–109) | 709 (525–803) | 122 (118–165) |
| mcp-read | 69 (51–74) | 6646 (2718–7923) | 71 (63–81) | 79 (77–123) | 3497 (2465–4499) | 372 (290–387) |
| mcp-write | 66 (64–97) | 1308 (724–1545) | 75 (64–77) | 95 (71–115) | 1590 (1030–1750) | 172 (32–233) |
| healthz | 50 (47–57) | 27759 (25347–31674) | 54 (50–71) | 72 (60–85) | 27411 (13096–28832) | 3843 (1329–4886) |

Latency at 64 connections, p50 / p95 / p99 in ms, median of rounds:

| Route | SQLite before | SQLite after | PG before | PG before, analysed | PG after | Django PG |
| --- | --- | --- | --- | --- | --- | --- |
| feed | 32.6 / 60.8 / 8617 | 35.1 / 53.2 / 69.5 | 58.2 / 95.9 / 4533 | 67.5 / 96.2 / 4433 | 52.2 / 66.3 / 76.9 | 323 / 913 / 1077 |
| event-3 | 59.1 / 97.5 / 12362 | 68.7 / 97.3 / 130 | 118 / 171 / 7518 | 107 / 145 / 6701 | 89.4 / 131 / 171 | 849 / 1945 / 2019 |
| event-3:user | 118 / 156 / 11732 | 93.8 / 127 / 151 | 283 / 378 / 3977 | 249 / 412 / 3620 | 158 / 191 / 211 | 1172 / 4069 / 4361 |
| event-dense | 244 / 703 / 6504 | 344 / 768 / 1140 | 302 / 492 / 5915 | 304 / 450 / 3790 | 303 / 543 / 831 | 1047 / 3360 / 3593 |
| event-dense:user | 317 / 532 / 6451 | 387 / 807 / 1124 | 384 / 806 / 6066 | 436 / 693 / 6384 | 366 / 590 / 684 | 1103 / 3468 / 3692 |
| session:user | 70.2 / 95.1 / 17610 | 68.7 / 84.6 / 102 | 237 / 291 / 6714 | 191 / 259 / 6952 | 96.8 / 127 / 139 | 836 / 2314 / 2538 |
| enroll-post:user | 183 / 377 / 6614 | 99.1 / 161 / 261 | 269 / 601 / 2970 | 220 / 631 / 2864 | 147 / 178 / 188 | 889 / 2231 / 2270 |
| panel-facilitators:manager | 89.2 / 133 / 19007 | 75.2 / 115 / 154 | 177 / 261 / 7510 | 165 / 206 / 8466 | 151 / 189 / 216 | 837 / 1839 / 1934 |
| timetable:manager | 173 / 262 / 14791 | 139 / 207 / 247 | 467 / 745 / 4476 | 330 / 416 / 7533 | 195 / 241 / 273 | 1337 / 3757 / 3870 |
| proposals:manager | 90.5 / 117 / 19812 | 67.5 / 97.3 / 118 | 191 / 271 / 8831 | 197 / 277 / 9113 | 111 / 135 / 144 | 444 / 1899 / 1962 |
| board | 34.8 / 77.0 / 34998 | 30.2 / 46.9 / 57.4 | 37.1 / 87.5 / 27584 | 33.2 / 65.7 / 28010 | 45.1 / 64.5 / 73.8 | 252 / 545 / 578 |
| board:user | 55.2 / 89.7 / 29094 | 54.3 / 75.4 / 90.9 | 113 / 179 / 18387 | 99.8 / 154 / 15212 | 84.5 / 105 / 118 | 264 / 961 / 1022 |
| profile:user | 80.6 / 144 / 29681 | 64.1 / 94.7 / 109 | 157 / 279 / 14981 | 150 / 192 / 12597 | 89.0 / 110 / 123 | 218 / 1310 / 1347 |
| mcp-read | 16.3 / 23.5 / 48889 | 9.5 / 14.4 / 17.3 | 36.4 / 60.3 / 41488 | 22.5 / 40.1 / 36570 | 18.1 / 23.1 / 26.0 | 145 / 365 / 473 |
| mcp-write | 78.8 / 168 / 23192 | 43.3 / 73.1 / 132 | 112 / 147 / 25352 | 101 / 143 / 19802 | 39.6 / 47.8 / 55.3 | 190 / 740 / 802 |
| healthz | 9.6 / 16.1 / 60721 | 2.1 / 4.2 / 6.6 | 9.7 / 16.8 / 52225 | 7.5 / 16.1 / 42855 | 2.1 / 4.2 / 6.2 | 12.4 / 39.5 / 46.5 |

## Memory, CPU and start-up

| Server | Cold start ms | SSR sidecar start ms | First dense page ms | Idle RSS MB | Peak RSS MB | CPU ms per request, dense page c8 |
| --- | --- | --- | --- | --- | --- | --- |
| Rust SQLite, before | 34 (31–37) | 531 (516–539) | 151 (136–155) | 566 (565–568) | 1583 | 29.5 |
| Rust PG, before | 48 (39–51) | 531 (531–557) | 147 (145–161) | 565 (563–568) | 1528 | 24.0 |
| Django PG, not analysed | 1413 (1363–1888) | none | 279 (243–296) | 701 (701–702) | 882 | 42.2 |
| Rust PG, before, analysed | 80 (66–183) | 537 (460–8880) | 164 (146–3032) | 562 (555–564) | 1544 | 27.1 |
| Rust SQLite, after | 30 (24–42) | 508 (432–679) | 136 (110–143) | 566 (542–570) | 1571 | 15.6 |
| Rust PG, after | 44 (29–97) | 455 (447–619) | 148 (120–195) | 558 (555–565) | 1482 | 14.2 |
| Django PG, analysed | 2042 (1533–4368) | none | 315 (270–633) | 700 (699–705) | 883 | 46.7 |

Medians of the units (min–max). Cold start is the server alone; Rust also starts
its SSR sidecar, timed beside it, and the sidecar is ready in about half a
second, so a Rust deploy is ready about 0.5 s after start and Django's about 1.4
to 2 s. RSS adds every process of the tree, so the four Node workers of the
sidecar each count the code they share. Peak RSS is the highest sample in any
measurement of the column: Rust reaches it at 64 connections on the signed-in
dense page, where the sidecar renders 600 KB pages in parallel; Django's four
workers stay near their idle size. CPU per request is the server tree only
(PostgreSQL not included): the session clean-up stalls cost the "before" Rust
server about half its CPU.

## Where the time goes

Query counts per request (from the wide events): feed 6, notice board 4,
three-session event 10, dense event 9, session page 25, enrolment POST 33,
facilitators 19, proposals 23, timetable 28, profile 15, MCP call 4.

At one connection, server-side rendering is about half of a page's time:
the dense page takes 16.9 ms with SSR and 4.8 ms without it on SQLite,
the three-session page 4.7 and 2.4 ms. A CPU profile at 8 connections on
the dense page splits the machine about 42 % Rust and 58 % the Node
sidecar.

- In the sidecar, React's `renderToString` is about 35 % of its time and
  serialising the 430 KB of HTML into the JSON answer another 20 %. The
  dense page is 608 KB with SSR (175 KB without; Django's is 450 KB).
- In Rust, turning the page's props into `serde_json::Value` is about 19 %,
  sending them to the sidecar and parsing its answer another 19 %, copying
  memory 12 %, the queries 13 %.

Those costs come with Inertia's design (props as JSON, a second process
that renders them, the HTML sent back as JSON) rather than with one slow
query, so this round left them. The dense page's correlated subqueries
take 2.3 to 3 ms on PostgreSQL and were not changed either. Caching pages
or props would hide the cost, and this round adds none: pages differ per
viewer, and Django writes the same tables with no way to tell a Rust cache.

The enrolment POST is the slowest write at 33 queries, and the timetable
the slowest panel page at 28; both are within 2 to 3 times their read-only
neighbours.

## Re-run after the review fixes (2026-12-19)

Commit `09b512bdb`, which holds the fixes for the code review (ban reads on
the event page, row locks on PostgreSQL, the two-tier session files, the
moderation and enrollment fixes). Same machine type, same seed, same method;
three rounds per server, labelled `after-review` in
`benchmarks/results-2026-12-19.json` (a second file, same shape as
`results.json`). Each unit
started with a one-minute load under 1.5. During round 1 of the Rust server
on PostgreSQL a Python test run and a `git push` hook ran on the machine for
about two minutes; rounds 2 and 3 had no other work.

Requests per second at 8 connections, median of three rounds (min–max):

| Route | Rust on SQLite | Rust on PostgreSQL | Django on PostgreSQL |
| --- | --- | --- | --- |
| feed | 1118 (904–1222) | 666 (573–723) | 130 (125–168) |
| event-3 | 603 (503–645) | 373 (363–449) | 56 (52–87) |
| event-3:user | 456 (374–478) | 250 (226–278) | 26 (14–37) |
| event-dense | 173 (129–183) | 125 (95–136) | 45 (43–46) |
| event-dense:user | 143 (124–155) | 97 (94–105) | 24 (23–27) |
| session:user | 646 (578–654) | 293 (198–336) | 49 (40–54) |
| enroll-post:user | 845 (696–858) | 415 (402–443) | 44 (40–47) (333 unexpected) |
| panel-facilitators:manager | 512 (412–533) | 288 (279–327) | 49 (39–55) |
| timetable:manager | 317 (238–321) | 191 (159–197) | 33 (25–36) |
| proposals:manager | 600 (490–621) | 329 (313–362) | 61 (49–62) |
| board | 1184 (1016–1250) | 901 (898–914) | 222 (198–255) |
| board:user | 770 (765–821) | 497 (494–516) | 112 (82–121) |
| profile:user | 717 (700–725) | 440 (432–447) | 93 (78–93) |
| mcp-read | 3591 (3300–4090) | 2167 (2084–2301) | 192 (190–253) |
| mcp-write | 974 (847–1113) | 948 (919–1026) | 135 (128–145) |
| healthz | 11499 (10469–13670) | 10338 (9540–11244) | 2420 (2326–2479) |

Latency at 8 connections, p50 / p95 / p99 in ms, median of rounds:

| Route | Rust on SQLite | Rust on PostgreSQL | Django on PostgreSQL |
| --- | --- | --- | --- |
| feed | 6.7 / 10.7 / 13.4 | 11.3 / 17.3 / 22.9 | 53.3 / 81.3 / 111 |
| event-3 | 12.8 / 19.6 / 23.8 | 20.2 / 32.9 / 51.8 | 106 / 279 / 315 |
| event-3:user | 17.0 / 25.0 / 30.4 | 30.9 / 45.6 / 56.3 | 343 / 502 / 552 |
| event-dense | 44.5 / 67.8 / 81.2 | 59.7 / 108 / 134 | 97.3 / 379 / 475 |
| event-dense:user | 54.2 / 78.1 / 93.9 | 78.6 / 126 / 153 | 247 / 603 / 639 |
| session:user | 12.1 / 17.7 / 21.9 | 26.8 / 38.0 / 44.4 | 86.8 / 334 / 364 |
| enroll-post:user | 7.5 / 16.4 / 46.3 | 18.3 / 29.5 / 35.7 | 135 / 321 / 355 |
| panel-facilitators:manager | 14.7 / 24.2 / 31.0 | 26.6 / 41.5 / 52.9 | 85.0 / 397 / 622 |
| timetable:manager | 24.0 / 37.2 / 47.1 | 40.2 / 61.2 / 72.5 | 183 / 530 / 585 |
| proposals:manager | 13.0 / 19.0 / 22.9 | 23.8 / 34.4 / 40.0 | 103 / 263 / 293 |
| board | 6.4 / 10.2 / 13.5 | 8.5 / 13.1 / 16.1 | 31.2 / 65.2 / 80.6 |
| board:user | 10.0 / 15.6 / 19.1 | 15.4 / 23.3 / 27.4 | 60.7 / 141 / 162 |
| profile:user | 10.6 / 17.1 / 21.7 | 17.3 / 27.6 / 35.8 | 50.3 / 207 / 217 |
| mcp-read | 1.9 / 4.0 / 6.4 | 3.4 / 6.0 / 8.3 | 25.3 / 85.0 / 94.8 |
| mcp-write | 3.0 / 22.4 / 106 | 8.0 / 12.8 / 16.2 | 45.5 / 95.6 / 114 |
| healthz | 0.6 / 1.4 / 2.3 | 0.7 / 1.6 / 2.5 | 2.8 / 6.2 / 8.6 |

Start-up, median of three: the Rust server answers in 33 ms (SQLite) and
43 ms (PostgreSQL) and its SSR sidecar is up after about 0.6 s; Django
takes 2.1 s. Idle memory is about 570 MB for Rust with its four SSR workers
and 700 MB for Django.

### These numbers are lower than the 2026-12-14 run, and most of that is the machine

Against the "PG after" column above, the Rust server on PostgreSQL is 15 to
50% lower, and Django is up to 40% lower (one route is higher). A different
container served this run, so the two runs cannot be compared directly.

To separate the code from the machine, the old binary (`1582d84db`) and the
new one (`09b512bdb`) were measured in turn on this machine, on PostgreSQL,
at 8 connections only, three rounds each (labels `ab-old` and `ab-new`):

| Route | `1582d84db` | `09b512bdb` |
| --- | --- | --- |
| feed | 657 (598–758) | 737 (684–775) |
| event-3 | 451 (394–480) | 411 (409–460) |
| event-3:user | 296 (268–307) | 273 (251–292) |
| board | 1024 (986–1088) | 1021 (1000–1103) |
| board:user | 624 (560–636) | 619 (597–622) |
| mcp-read | 2969 (2535–2979) | 2624 (2475–2788) |
| mcp-write | 1251 (1194–1265) | 1190 (1104–1225) |
| healthz | 15057 (14884–16695) | 13932 (12765–13994) |

The new binary is 0 to 10% slower: about 7% on `/healthz/`, 5 to 12% on the
MCP endpoints, 8% on the event page, and nothing measurable on the board.
The feed went the other way, which is noise (its rounds overlap). Server CPU
per request rose from 0.14 to 0.16 ms on `/healthz/` and from 7.1 to 8.1 ms
on the signed-in event page. The number of queries per page did not rise
(the event page makes 10 on both binaries, the feed and the board one
fewer on the new one), so the cost is in the server's own work per
request. It was not profiled, and nothing was optimised for this run.

The A/B numbers are also higher than the full run on the same day (for
example `/healthz/` 13,932 against 10,338). The full run measures 16 routes
at 1, 8 and 64 connections back to back and the load average stays high
between units; the A/B measured 8 routes at one level. Read the full-run
table as the conservative figure.

The ratio to Django holds: 4 to 11 times on every route except the dense
event page (2.8 times), where Node server-side rendering is about half of
the time.

## Not measured

- Anything a browser sees: hydration, Largest Contentful Paint, JavaScript
  and CSS download, Lighthouse. These are server numbers only.
- Network: no TLS, no Cloudflare, no compression (neither server compresses;
  Cloudflare does in production), no latency between client and server.
- Production hardware, more than one container, or the production database
  size. The seed holds 63 events and 207 sessions, 112 of them in the
  dense event; a sphere with years of events will query differently.
- Django on SQLite, and Rust on SQLite under concurrent writers from Django.
- Sessions in the cookie driver (the slice's development default) or
  Django's session store under the same load.
- Long runs: each measurement is 5 seconds after 20 warm-up requests, so a
  slow leak, a growing session directory over hours, or autovacuum is not
  covered. The session sweep runs every five minutes and no unit lasted
  long enough to see it run under load.
- Background work under load: the jobs tick polls every second in every
  unit, but nothing measured here waits for a queued job.
- The two servers do not always do the same work for the enrolment POST at
  8 and 64 connections: concurrent cancels make Django re-render the form
  with an error (status 200, counted as unexpected), where Rust redirects.
  Those Django rows measure a mix of both.
