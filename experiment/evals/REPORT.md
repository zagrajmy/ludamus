# Evals: Django (old) vs rat-stack + Effect UI (new)

Same seeded database (`dev.e2e.sqlite3`), same machine, same port, one process each (Django: gunicorn 1 worker × 2 threads with WhiteNoise; new: one Node process). Numbers come from `mise run experiment:evals`; rerun it to refresh this file. A ratio below 1 means the new app is smaller or faster.

## Server latency under load

8 concurrent connections, 8 s per page after 5 warm-up requests. TTFB is time to first byte of the HTML.

| Page | old TTFB p50 | new TTFB p50 | ratio | old p95 | new p95 | old req/s | new req/s | ratio |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| events feed (crew sphere root) `/` | 167 ms | 23 ms | 0.14× | 203 ms | 36 ms | 46 | 328 | 7.12× |
| landing (root sphere, anonymous) `/` | 145 ms | 40 ms | 0.28× | 177 ms | 53 ms | 54 | 195 | 3.63× |
| event page (3 sessions) `/event/autumn-open/` | 353 ms | 71 ms | 0.20× | 386 ms | 93 ms | 23 | 110 | 4.86× |
| event page (dense, 100+ sessions) `/event/kapitularz-2025-anonymized/` | 566 ms | 221 ms | 0.39× | 661 ms | 276 ms | 14 | 35 | 2.51× |
| proposal wizard entry `/event/open-mic/session/propose/` | 178 ms | 34 ms | 0.19× | 245 ms | 49 ms | 42 | 220 | 5.24× |
| about `/about/` | 80 ms | 24 ms | 0.30× | 98 ms | 36 ms | 98 | 316 | 3.24× |
| panel facilitators (manager) `/panel/event/frostfire-con/facilitators/` | 410 ms | 62 ms | 0.15× | 459 ms | 96 ms | 19 | 122 | 6.32× |
| event page (signed in) `/event/enroll-states/` | 486 ms | 59 ms | 0.12× | 576 ms | 80 ms | 16 | 130 | 8.00× |

## Page weight and browser timings

Cold load in headless Chromium, cache empty. Transfer bytes include headers.

| Page | old status/new | old requests | new requests | old transfer | new transfer | ratio | old HTML | new HTML | old JS | new JS | old CSS | new CSS | old LCP | new LCP | console errors old/new |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| events feed (crew sphere root) | 200/200 | 24 | 16 | 471.7 kB | 670.6 kB | 1.42× | 45.6 kB | 20.1 kB | 104.1 kB | 393.0 kB | 255.9 kB | 204.9 kB | 248 ms | 116 ms | 0/0 |
| landing (root sphere, anonymous) | 200/200 | 26 | 8 | 617.2 kB | 749.2 kB | 1.21× | 181.0 kB | 92.2 kB | 106.2 kB | 378.9 kB | 255.9 kB | 204.9 kB | 296 ms | 188 ms | 0/0 |
| event page (3 sessions) | 200/200 | 38 | 23 | 586.3 kB | 790.5 kB | 1.35× | 123.8 kB | 67.4 kB | 158.2 kB | 471.8 kB | 256.9 kB | 204.9 kB | 248 ms | 128 ms | 0/0 |
| event page (dense, 100+ sessions) | 200/200 | 37 | 24 | 881.4 kB | 1072.0 kB | 1.22× | 434.1 kB | 359.0 kB | 158.2 kB | 476.4 kB | 256.9 kB | 204.9 kB | 300 ms | 208 ms | 0/0 |
| proposal wizard entry | 200/200 | 24 | 21 | 447.1 kB | 722.2 kB | 1.62× | 50.8 kB | 26.8 kB | 108.2 kB | 458.8 kB | 255.9 kB | 204.9 kB | 152 ms | 108 ms | 0/0 |
| about | 200/200 | 24 | 6 | 465.1 kB | 652.0 kB | 1.40× | 57.6 kB | 27.0 kB | 104.1 kB | 373.6 kB | 255.9 kB | 204.9 kB | 144 ms | 104 ms | 0/0 |
| panel facilitators (manager) | 200/200 | 35 | 36 | 984.8 kB | 817.9 kB | 0.83× | 173.9 kB | 80.4 kB | 481.3 kB | 500.1 kB | 255.9 kB | 204.9 kB | 220 ms | 132 ms | 1/0 |
| event page (signed in) | 200/200 | 45 | 35 | 943.0 kB | 844.3 kB | 0.90× | 114.3 kB | 58.5 kB | 525.7 kB | 545.9 kB | 256.9 kB | 204.9 kB | 252 ms | 112 ms | 1/0 |

## Web vitals under throttling

Headless Chromium, 1280×720, CPU slowed 4×, network 150 ms latency and 1.6 Mbit/s down, responses gzip-compressed by a proxy in front of the server as the production edge does, cache empty, median of 3 runs. LCP and CLS are read after load; INP is the slowest of the scripted interactions on that page (theme switch everywhere; filters, search, rooms tab and session dialog on event pages). `steps` is performed/scripted; a step whose control a server does not render is skipped.

| Page | old LCP | new LCP | ratio | old CLS | new CLS | old INP | new INP | ratio | steps old/new |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| events feed (crew sphere root) | 1488 ms | 952 ms | 0.64× | 0.0009 | 0.0007 | 128 ms | 104 ms | 0.81× | 2/2 · 2/2 |
| landing (root sphere, anonymous) | 2068 ms | 1860 ms | 0.90× | 0.0001 | 0.0004 | 328 ms | 352 ms | 1.07× | 2/2 · 2/2 |
| event page (3 sessions) | 1056 ms | 828 ms | 0.78× | 0.0025 | 0.0024 | 240 ms | 216 ms | 0.90× | 7/10 · 7/10 |
| event page (dense, 100+ sessions) | 1308 ms | 972 ms | 0.74× | 0.2687 | 0.2655 | 728 ms | 672 ms | 0.92× | 9/10 · 10/10 |
| proposal wizard entry | 888 ms | 672 ms | 0.76× | 0.0014 | 0.0013 | 152 ms | 112 ms | 0.74× | 2/2 · 2/2 |
| about | 888 ms | 716 ms | 0.81× | 0 | 0 | 128 ms | 104 ms | 0.81× | 2/2 · 2/2 |
| panel facilitators (manager) | 992 ms | 772 ms | 0.78× | 0.0046 | 0.0044 | 232 ms | 184 ms | 0.79× | 2/2 · 2/2 |
| event page (signed in) | 1008 ms | 772 ms | 0.77× | 0.0019 | 0.0017 | 208 ms | 152 ms | 0.73× | 9/10 · 9/10 |

## Acceptance: the existing Playwright suite

Baseline (Django) run finished 2026-12-05T20:27:47.755Z; new-server run finished 2026-12-06T05:14:37.668Z. In-slice spec files: 65 of 65.

| Scope | old passed/failed/skipped | new passed/failed/skipped |
| --- | --- | --- |
| In slice | 397/4/0 | 281/45/75 |
| Whole suite | 397/4/0 | 281/45/75 |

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
| whole application (all source, templates, client; tests excluded) | 1246 | 131267 | 819 | 64642 | 0.49× |
| events feed page | 7 | 301 | 6 | 483 | 1.60× |
| event page (programme, schedule, rooms, session cards) | 38 | 4888 | 19 | 4977 | 1.02× |
| enrollment (enroll page, offers, waitlist promotion, anonymous enrollment) | 17 | 4584 | 55 | 6756 | 1.47× |
| proposal wizard (propose a session) | 17 | 2425 | 30 | 5157 | 2.13× |
| organiser panel core (shell, tracks, facilitators, proposals, accept) | 32 | 6278 | 42 | 4828 | 0.77× |
