# Evals: Django (old) vs rat-stack + Effect UI (new)

Same seeded database (`dev.e2e.sqlite3`), same machine, same port, one process each (Django: gunicorn 1 worker × 2 threads with WhiteNoise; new: one Node process). Numbers come from `mise run experiment:evals`; rerun it to refresh this file. A ratio below 1 means the new app is smaller or faster.

## Server latency under load

8 concurrent connections, 8 s per page after 5 warm-up requests. TTFB is time to first byte of the HTML.

| Page | old TTFB p50 | new TTFB p50 | ratio | old p95 | new p95 | old req/s | new req/s | ratio |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| events feed (crew sphere root) `/` | 141 ms | 25 ms | 0.18× | 188 ms | 48 ms | 55 | 275 | 5.04× |
| landing (root sphere, anonymous) `/` | 122 ms | 41 ms | 0.34× | 164 ms | 62 ms | 63 | 182 | 2.88× |
| event page (3 sessions) `/event/autumn-open/` | 280 ms | 65 ms | 0.23× | 347 ms | 107 ms | 28 | 114 | 4.13× |
| event page (dense, 100+ sessions) `/event/kapitularz-2025-anonymized/` | 453 ms | 206 ms | 0.46× | 713 ms | 360 ms | 17 | 35 | 2.07× |
| proposal wizard entry `/event/open-mic/session/propose/` | 153 ms | 36 ms | 0.23× | 201 ms | 55 ms | 51 | 209 | 4.09× |
| about `/about/` | 70 ms | 23 ms | 0.32× | 94 ms | 43 ms | 111 | 292 | 2.62× |
| panel facilitators (manager) `/panel/event/frostfire-con/facilitators/` | 338 ms | 60 ms | 0.18× | 401 ms | 94 ms | 23 | 125 | 5.40× |
| event page (signed in) `/event/enroll-states/` | 374 ms | 72 ms | 0.19× | 488 ms | 99 ms | 20 | 109 | 5.34× |

## Page weight and browser timings

Cold load in headless Chromium, cache empty. Transfer bytes include headers.

| Page | old status/new | old requests | new requests | old transfer | new transfer | ratio | old HTML | new HTML | old JS | new JS | old CSS | new CSS | old LCP | new LCP | console errors old/new |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| events feed (crew sphere root) | 200/200 | 23 | 16 | 474.1 kB | 674.8 kB | 1.42× | 46.0 kB | 20.1 kB | 103.0 kB | 396.1 kB | 258.9 kB | 206.0 kB | 336 ms | 156 ms | 0/0 |
| landing (root sphere, anonymous) | 200/200 | 25 | 8 | 619.5 kB | 753.4 kB | 1.22× | 181.5 kB | 92.2 kB | 105.1 kB | 382.1 kB | 258.9 kB | 206.0 kB | 252 ms | 196 ms | 0/0 |
| event page (3 sessions) | 200/200 | 37 | 26 | 590.1 kB | 842.3 kB | 1.43× | 125.7 kB | 68.8 kB | 157.1 kB | 521.1 kB | 259.9 kB | 206.0 kB | 284 ms | 140 ms | 0/0 |
| event page (dense, 100+ sessions) | 200/200 | 36 | 28 | 889.9 kB | 1131.6 kB | 1.27× | 440.6 kB | 359.1 kB | 157.1 kB | 534.7 kB | 259.9 kB | 206.0 kB | 304 ms | 168 ms | 0/0 |
| proposal wizard entry | 200/200 | 23 | 21 | 449.5 kB | 744.1 kB | 1.66× | 51.2 kB | 26.8 kB | 107.0 kB | 479.5 kB | 258.9 kB | 206.0 kB | 188 ms | 116 ms | 0/0 |
| about | 200/200 | 23 | 6 | 467.4 kB | 656.2 kB | 1.40× | 58.0 kB | 27.0 kB | 103.0 kB | 376.8 kB | 258.9 kB | 206.0 kB | 168 ms | 116 ms | 0/0 |
| panel facilitators (manager) | 200/200 | 34 | 34 | 997.2 kB | 824.8 kB | 0.83× | 174.7 kB | 82.1 kB | 484.4 kB | 504.2 kB | 258.9 kB | 206.0 kB | 236 ms | 128 ms | 1/0 |
| event page (signed in) | 200/200 | 44 | 33 | 949.9 kB | 850.2 kB | 0.90× | 114.8 kB | 58.7 kB | 528.7 kB | 550.5 kB | 259.9 kB | 206.0 kB | 224 ms | 132 ms | 1/0 |

## Web vitals under throttling

Headless Chromium, 1280×720, CPU slowed 4×, network 150 ms latency and 1.6 Mbit/s down, responses gzip-compressed by a proxy in front of the server as the production edge does, cache empty, median of 3 runs. LCP and CLS are read after load; INP is the slowest of the scripted interactions on that page (theme switch everywhere; filters, search, rooms tab and session dialog on event pages). `steps` is performed/scripted; a step whose control a server does not render is skipped.

| Page | old LCP | new LCP | ratio | old CLS | new CLS | old INP | new INP | ratio | steps old/new |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| events feed (crew sphere root) | 1524 ms | 948 ms | 0.62× | 0.0001 | 0.0001 | 80 ms | 56 ms | 0.70× | 2/2 · 2/2 |
| landing (root sphere, anonymous) | 1892 ms | 1668 ms | 0.88× | 0 | 0 | 264 ms | 192 ms | 0.73× | 2/2 · 2/2 |
| event page (3 sessions) | 1068 ms | 760 ms | 0.71× | 0.0005 | 0.0005 | 200 ms | 136 ms | 0.68× | 7/10 · 7/10 |
| event page (dense, 100+ sessions) | 1324 ms | 824 ms | 0.62× | 0.0033 | 0.0019 | 672 ms | 264 ms | 0.39× | 10/10 · 10/10 |
| proposal wizard entry | 968 ms | 660 ms | 0.68× | 0.0002 | 0.0002 | 112 ms | 96 ms | 0.86× | 2/2 · 2/2 |
| about | 1076 ms | 680 ms | 0.63× | 0 | 0 | 104 ms | 64 ms | 0.62× | 2/2 · 2/2 |
| panel facilitators (manager) | 1016 ms | 744 ms | 0.73× | 0.0028 | 0.0014 | 232 ms | 104 ms | 0.45× | 2/2 · 2/2 |
| event page (signed in) | 1032 ms | 752 ms | 0.73× | 0.0003 | 0.0003 | 232 ms | 128 ms | 0.55× | 9/10 · 9/10 |

## Third target: Laravel Rust + Inertia React

Release build, production config, no compression, its own port and database copy. `capped` sets TOKIO_WORKER_THREADS=2 to match gunicorn's two threads; `csr` turns the SSR sidecar off, so the HTML is an empty shell until JavaScript runs. Ranges are min–max over repeated runs of each target.

| Page | target | runs | TTFB p50 | TTFB p95 | req/s | errors | transfer | LCP | CLS | INP | steps |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| events feed (crew sphere root) | Django | 3 | 130.1–146.0 ms | 160.2–185.9 ms | 53–60 | 0 | 465.0 kB | 2800–2832 | 0.0009 | 64–120 | 2/2 |
| events feed (crew sphere root) | Node | 3 | 14.7–19.2 ms | 20.4–35.1 ms | 367–526 | 0 | 686.0 kB | 3852–3864 | 0.0007 | 48–64 | 2/2 |
| events feed (crew sphere root) | rust-csr-capped | 3 | 4.5–6.6 ms | 6.9–13.0 ms | 1108–1720 | 0 | 782.4 kB | 4580–4596 | 0.0009 | 56–96 | 2/2 |
| events feed (crew sphere root) | rust-ssr-capped | 4 | 5.4–12.9 ms | 10.0–25.0 ms | 543–1361 | 0 | 800.9 kB–829.2 kB | 1008–3760 | 0.0001–0.0009 | 56–88 | 2/2 |
| events feed (crew sphere root) | rust-ssr | 4 | 4.9–8.1 ms | 8.9–14.5 ms | 895–1502 | 0 | 800.9 kB | 1676–3776 | 0.0009 | 56–104 | 2/2 |
| landing (root sphere, anonymous) | Django | 3 | 94.9–120.2 ms | 114.7–177.1 ms | 63–82 | 0 | 610.6 kB | 3800–3904 | 0.0001 | 160–264 | 2/2 |
| landing (root sphere, anonymous) | Node | 3 | 24.7–33.5 ms | 37.9–45.1 ms | 230–290 | 0 | 765.0 kB | 4252–4288 | 0.0001 | 144–184 | 2/2 |
| landing (root sphere, anonymous) | rust-csr-capped | 3 | 2.5–3.5 ms | 4.0–9.4 ms | 1838–3095 | 0 | 878.8 kB | 5408–5660 | 0.0001 | 136–232 | 2/2 |
| landing (root sphere, anonymous) | rust-ssr-capped | 4 | 9.9–22.1 ms | 21.4–44.5 ms | 320–700 | 0 | 970.4 kB–999.3 kB | 1432–4928 | 0.0000–0.0004 | 128–216 | 2/2 |
| landing (root sphere, anonymous) | rust-ssr | 4 | 9.4–17.2 ms | 19.2–37.7 ms | 414–730 | 0 | 970.4 kB | 1896–5164 | 0.0004 | 128–208 | 2/2 |
| event page (3 sessions) | Django | 3 | 237.9–265.1 ms | 269.2–312.9 ms | 30–33 | 0 | 582.1 kB | 3164–3200 | 0.0023 | 120–216 | 5/8 |
| event page (3 sessions) | Node | 3 | 42.9–50.7 ms | 53.4–64.4 ms | 158–181 | 0 | 838.4 kB | 4168–4192 | 0.0022 | 112–136 | 5/8 |
| event page (3 sessions) | rust-csr-capped | 3 | 9.2–15.1 ms | 12.9–26.1 ms | 509–847 | 0 | 813.4 kB | 4540–4676 | 0.0023 | 88–160 | 5/8 |
| event page (3 sessions) | rust-ssr-capped | 4 | 9.9–31.7 ms | 19.0–59.6 ms | 230–726 | 0 | 862.8 kB–952.1 kB | 800–3620 | 0.0006–0.0023 | 88–200 | 5/8, 7/10 |
| event page (3 sessions) | rust-ssr | 4 | 10.4–19.7 ms | 19.7–41.9 ms | 360–691 | 0 | 862.8 kB | 1140–3728 | 0.0023 | 64–160 | 5/8, 7/10 |
| event page (dense, 100+ sessions) | Django | 3 | 332.4–427.1 ms | 396.6–644.4 ms | 18–23 | 0 | 875.7 kB | 3516–3548 | 0.2677 | 200–256 | 7/8 |
| event page (dense, 100+ sessions) | Node | 3 | 166.2–197.1 ms | 207.9–250.8 ms | 39–47 | 0 | 1112.9 kB | 4840–4868 | 0.2659 | 176–288 | 8/8 |
| event page (dense, 100+ sessions) | rust-csr-capped | 3 | 28.5–30.8 ms | 42.0–55.6 ms | 242–276 | 0 | 930.3 kB | 5212–5272 | 0.2675 | 320–336 | 8/8 |
| event page (dense, 100+ sessions) | rust-ssr-capped | 4 | 32.4–124.0 ms | 58.7–261.8 ms | 55–220 | 0 | 1166.7 kB–1428.9 kB | 792–4320 | 0.0019–0.2675 | 312–392 | 8/8, 10/10 |
| event page (dense, 100+ sessions) | rust-ssr | 4 | 30.0–65.9 ms | 53.1–137.5 ms | 109–243 | 0 | 1166.7 kB | 1248–4452 | 0.2675–0.2679 | 320–480 | 8/8, 10/10 |
| about | Django | 3 | 54.9–70.9 ms | 71.7–98.8 ms | 109–140 | 0 | 458.3 kB–458.4 kB | 2428–2536 | 0.0000 | 80–120 | 2/2 |
| about | Node | 3 | 17.2–20.4 ms | 22.7–33.4 ms | 369–443 | 0 | 667.2 kB | 3224–3348 | 0.0000 | 56–80 | 2/2 |
| about | rust-csr-capped | 3 | 1.5–3.8 ms | 2.2–8.7 ms | 1857–5256 | 0 | 771.7 kB | 4240–4312 | 0.0000 | 64–88 | 2/2 |
| about | rust-ssr-capped | 4 | 4.5–13.4 ms | 9.5–25.1 ms | 544–1514 | 0 | 799.9 kB–828.4 kB | 668–3292 | 0.0000 | 56–112 | 2/2 |
| about | rust-ssr | 4 | 5.2–7.4 ms | 10.2–18.0 ms | 915–1376 | 0 | 799.9 kB | 1084–3296 | 0.0000 | 56–96 | 2/2 |

| Rust target | runs | process | CPU seconds | peak RSS |
| --- | ---: | --- | ---: | ---: |
| rust-csr-capped | 3 | server | 57.8–117.3 | 94 MB–95 MB |
| rust-ssr-capped | 4 | server | 32.7–61.4 | 105 MB–137 MB |
| rust-ssr-capped | 4 | sidecar | 26.9–36.6 | 372 MB–443 MB |
| rust-ssr | 4 | server | 38.2–114.2 | 132 MB–167 MB |
| rust-ssr | 4 | sidecar | 24.2–49.3 | 358 MB–440 MB |

## Acceptance: the existing Playwright suite

Baseline (Django) run finished 2026-12-05T20:27:47.755Z; new-server run finished 2026-12-06T15:25:03.003Z. In-slice spec files: 65 of 65.

| Scope | old passed/failed/skipped | new passed/failed/skipped |
| --- | --- | --- |
| In slice | 397/4/0 | 284/43/74 |
| Whole suite | 397/4/0 | 284/43/74 |

Per file: see `evals/results/e2e-matrix.md`.

## Differential tests of the ported rules

Hypothesis-generated cases exported from the Python rules and replayed through the TypeScript port.

| Rule | cases | mismatches |
| --- | ---: | ---: |
| availability | 300 | 0 |
| carried_answers | 56 | 0 |
| client_ip | 382 | 0 |
| day_turnover | 289 | 0 |
| details_form | 319 | 0 |
| distinct_recipients | 300 | 0 |
| durations | 488 | 0 |
| enrollment_policy | 286 | 0 |
| field_answers | 296 | 0 |
| field_requirements | 300 | 0 |
| field_validation | 397 | 0 |
| fill_freed_seats | 395 | 0 |
| is_valid_window_period | 300 | 0 |
| member_submit | 957 | 0 |
| membership_lookup | 157 | 0 |
| offer_resolution | 229 | 0 |
| person_field | 286 | 0 |
| personal_form | 397 | 0 |
| proposal_slug | 397 | 0 |
| select_promotable_parties | 396 | 0 |
| viewer_access | 290 | 0 |
| window_eligibility | 293 | 0 |

## Code size

Non-blank lines. The whole-application row compares a complete product with a slice and is there for scale only; the per-page rows compare like with like.

| Area | old files | old lines | new files | new lines | ratio |
| --- | ---: | ---: | ---: | ---: | ---: |
| whole application (all source, templates, client; tests excluded) | 1250 | 132080 | 827 | 65549 | 0.50× |
| events feed page | 7 | 301 | 6 | 483 | 1.60× |
| event page (programme, schedule, rooms, session cards) | 38 | 4893 | 20 | 5104 | 1.04× |
| enrollment (enroll page, offers, waitlist promotion, anonymous enrollment) | 17 | 4584 | 55 | 6783 | 1.48× |
| proposal wizard (propose a session) | 17 | 2425 | 30 | 5168 | 2.13× |
| organiser panel core (shell, tracks, facilitators, proposals, accept) | 32 | 6280 | 44 | 4992 | 0.79× |
