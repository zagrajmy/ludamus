# Evals: Django (old) vs rat-stack + Effect UI (new)

Same seeded database (`dev.e2e.sqlite3`), same machine, same port, one process each (Django: gunicorn 1 worker × 2 threads with WhiteNoise; new: one Node process). Numbers come from `mise run experiment:evals`; rerun it to refresh this file. A ratio below 1 means the new app is smaller or faster.

## Server latency under load

8 concurrent connections, 8 s per page after 5 warm-up requests. TTFB is time to first byte of the HTML.

| Page | old TTFB p50 | new TTFB p50 | ratio | old p95 | new p95 | old req/s | new req/s | ratio |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| events feed (crew sphere root) `/` | 176 ms | 22 ms | 0.12× | 210 ms | 41 ms | 44 | 337 | 7.69× |
| landing (root sphere, anonymous) `/` | 149 ms | 40 ms | 0.27× | 192 ms | 57 ms | 52 | 195 | 3.74× |
| event page (3 sessions) `/event/autumn-open/` | 342 ms | 67 ms | 0.20× | 395 ms | 86 ms | 23 | 118 | 5.11× |
| event page (dense, 100+ sessions) `/event/kapitularz-2025-anonymized/` | 488 ms | 186 ms | 0.38× | 573 ms | 252 ms | 16 | 42 | 2.61× |
| proposal wizard entry `/event/open-mic/session/propose/` | 186 ms | 36 ms | 0.19× | 245 ms | 50 ms | 41 | 214 | 5.19× |
| about `/about/` | 89 ms | 23 ms | 0.26× | 112 ms | 36 ms | 88 | 329 | 3.74× |
| panel facilitators (manager) `/panel/event/frostfire-con/facilitators/` | 449 ms | 57 ms | 0.13× | 514 ms | 83 ms | 18 | 135 | 7.53× |
| event page (signed in) `/event/enroll-states/` | 449 ms | 54 ms | 0.12× | 521 ms | 87 ms | 17 | 140 | 8.02× |

## Page weight and browser timings

Cold load in headless Chromium, cache empty. Transfer bytes include headers.

| Page | old status/new | old requests | new requests | old transfer | new transfer | ratio | old HTML | new HTML | old JS | new JS | old CSS | new CSS | old LCP | new LCP | console errors old/new |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| events feed (crew sphere root) | 200/200 | 24 | 16 | 475.2 kB | 671.6 kB | 1.41× | 46.0 kB | 20.1 kB | 104.1 kB | 393.0 kB | 258.9 kB | 205.8 kB | 260 ms | 152 ms | 0/0 |
| landing (root sphere, anonymous) | 200/200 | 26 | 8 | 620.6 kB | 750.2 kB | 1.21× | 181.4 kB | 92.2 kB | 106.2 kB | 379.0 kB | 258.9 kB | 205.8 kB | 300 ms | 184 ms | 0/0 |
| event page (3 sessions) | 200/200 | 38 | 23 | 591.2 kB | 792.9 kB | 1.34× | 125.6 kB | 68.6 kB | 158.2 kB | 471.9 kB | 259.9 kB | 205.8 kB | 224 ms | 124 ms | 0/0 |
| event page (dense, 100+ sessions) | 200/200 | 37 | 25 | 884.9 kB | 1082.1 kB | 1.22× | 434.5 kB | 358.9 kB | 158.2 kB | 485.5 kB | 259.9 kB | 205.8 kB | 216 ms | 132 ms | 0/0 |
| proposal wizard entry | 200/200 | 24 | 21 | 450.6 kB | 723.3 kB | 1.61× | 51.2 kB | 26.8 kB | 108.2 kB | 458.9 kB | 258.9 kB | 205.8 kB | 180 ms | 100 ms | 0/0 |
| about | 200/200 | 24 | 6 | 468.5 kB | 653.0 kB | 1.39× | 57.9 kB | 27.0 kB | 104.1 kB | 373.7 kB | 258.9 kB | 205.8 kB | 168 ms | 76 ms | 0/0 |
| panel facilitators (manager) | 200/200 | 35 | 36 | 992.5 kB | 819.1 kB | 0.83× | 174.3 kB | 80.4 kB | 485.6 kB | 500.3 kB | 258.9 kB | 205.8 kB | 216 ms | 136 ms | 1/0 |
| event page (signed in) | 200/200 | 45 | 35 | 950.9 kB | 845.4 kB | 0.89× | 114.7 kB | 58.6 kB | 529.9 kB | 546.0 kB | 259.9 kB | 205.8 kB | 236 ms | 116 ms | 1/0 |

## Web vitals under throttling

Headless Chromium, 1280×720, CPU slowed 4×, network 150 ms latency and 1.6 Mbit/s down, responses gzip-compressed by a proxy in front of the server as the production edge does, cache empty, median of 3 runs. LCP and CLS are read after load; INP is the slowest of the scripted interactions on that page (theme switch everywhere; filters, search, rooms tab and session dialog on event pages). `steps` is performed/scripted; a step whose control a server does not render is skipped.

| Page | old LCP | new LCP | ratio | old CLS | new CLS | old INP | new INP | ratio | steps old/new |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| events feed (crew sphere root) | 1508 ms | 984 ms | 0.65× | 0.0001 | 0.0001 | 112 ms | 64 ms | 0.57× | 2/2 · 2/2 |
| landing (root sphere, anonymous) | 1944 ms | 1708 ms | 0.88× | 0 | 0 | 368 ms | 328 ms | 0.89× | 2/2 · 2/2 |
| event page (3 sessions) | 1040 ms | 832 ms | 0.80× | 0.0005 | 0.0005 | 256 ms | 184 ms | 0.72× | 7/10 · 7/10 |
| event page (dense, 100+ sessions) | 1284 ms | 928 ms | 0.72× | 0.0033 | 0.0019 | 784 ms | 288 ms | 0.37× | 10/10 · 10/10 |
| proposal wizard entry | 1168 ms | 696 ms | 0.60× | 0.0002 | 0.0002 | 144 ms | 96 ms | 0.67× | 2/2 · 2/2 |
| about | 888 ms | 744 ms | 0.84× | 0 | 0 | 184 ms | 72 ms | 0.39× | 2/2 · 2/2 |
| panel facilitators (manager) | 944 ms | 764 ms | 0.81× | 0.0032 | 0.0014 | 320 ms | 128 ms | 0.40× | 2/2 · 2/2 |
| event page (signed in) | 980 ms | 744 ms | 0.76× | 0.0003 | 0.0003 | 280 ms | 112 ms | 0.40× | 9/10 · 9/10 |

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
| whole application (all source, templates, client; tests excluded) | 1247 | 131489 | 820 | 64914 | 0.49× |
| events feed page | 7 | 301 | 6 | 483 | 1.60× |
| event page (programme, schedule, rooms, session cards) | 38 | 4890 | 20 | 5100 | 1.04× |
| enrollment (enroll page, offers, waitlist promotion, anonymous enrollment) | 17 | 4584 | 55 | 6756 | 1.47× |
| proposal wizard (propose a session) | 17 | 2425 | 30 | 5157 | 2.13× |
| organiser panel core (shell, tracks, facilitators, proposals, accept) | 32 | 6278 | 42 | 4832 | 0.77× |
