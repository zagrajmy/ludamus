# Evals: Django (old) vs rat-stack + Effect UI (new)

Same seeded database (`dev.e2e.sqlite3`), same machine, same port, one process each (Django: gunicorn 1 worker × 2 threads with WhiteNoise; new: one Node process). Numbers come from `mise run experiment:evals`; rerun it to refresh this file. A ratio below 1 means the new app is smaller or faster.

## Server latency under load

8 concurrent connections, 8 s per page after 5 warm-up requests. TTFB is time to first byte of the HTML.

| Page | old TTFB p50 | new TTFB p50 | ratio | old p95 | new p95 | old req/s | new req/s | ratio |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| events feed (crew sphere root) `/` | 166 ms | 22 ms | 0.13× | 202 ms | 32 ms | 46 | 351 | 7.56× |
| landing (root sphere, anonymous) `/` | 129 ms | 38 ms | 0.30× | 158 ms | 55 ms | 61 | 199 | 3.28× |
| event page (3 sessions) `/event/autumn-open/` | 310 ms | 58 ms | 0.19× | 366 ms | 83 ms | 25 | 130 | 5.12× |
| event page (dense, 100+ sessions) `/event/kapitularz-2025-anonymized/` | 497 ms | 263 ms | 0.53× | 574 ms | 329 ms | 16 | 30 | 1.87× |
| proposal wizard entry `/event/open-mic/session/propose/` | 165 ms | 33 ms | 0.20× | 205 ms | 46 ms | 47 | 235 | 5.01× |
| about `/about/` | 84 ms | 23 ms | 0.28× | 103 ms | 33 ms | 94 | 327 | 3.49× |
| panel facilitators (manager) `/panel/event/frostfire-con/facilitators/` | 400 ms | 57 ms | 0.14× | 463 ms | 73 ms | 20 | 138 | 6.97× |
| event page (signed in) `/event/enroll-states/` | 424 ms | 61 ms | 0.14× | 491 ms | 89 ms | 19 | 123 | 6.57× |

## Page weight and browser timings

Cold load in headless Chromium, cache empty. Transfer bytes include headers.

| Page | old status/new | old requests | new requests | old transfer | new transfer | ratio | old HTML | new HTML | old JS | new JS | old CSS | new CSS | old LCP | new LCP | console errors old/new |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| events feed (crew sphere root) | 200/200 | 24 | 16 | 471.7 kB | 688.0 kB | 1.46× | 45.6 kB | 20.1 kB | 104.1 kB | 408.1 kB | 255.9 kB | 207.2 kB | 180 ms | 112 ms | 0/0 |
| landing (root sphere, anonymous) | 200/200 | 26 | 10 | 617.2 kB | 767.3 kB | 1.24× | 181.0 kB | 92.3 kB | 106.2 kB | 394.7 kB | 255.9 kB | 207.2 kB | 248 ms | 196 ms | 0/0 |
| event page (3 sessions) | 200/200 | 38 | 23 | 587.8 kB | 810.2 kB | 1.38× | 125.2 kB | 68.5 kB | 158.2 kB | 488.1 kB | 256.9 kB | 207.2 kB | 204 ms | 128 ms | 0/0 |
| event page (dense, 100+ sessions) | 200/200 | 37 | 25 | 881.4 kB | 1091.1 kB | 1.24× | 434.1 kB | 358.9 kB | 158.2 kB | 493.3 kB | 256.9 kB | 207.2 kB | 260 ms | 216 ms | 0/0 |
| proposal wizard entry | 200/200 | 24 | 20 | 447.1 kB | 739.5 kB | 1.65× | 50.8 kB | 26.7 kB | 108.2 kB | 473.8 kB | 255.9 kB | 207.2 kB | 156 ms | 108 ms | 0/0 |
| about | 200/200 | 24 | 7 | 465.1 kB | 669.5 kB | 1.44× | 57.6 kB | 27.1 kB | 104.1 kB | 388.8 kB | 255.9 kB | 207.2 kB | 152 ms | 108 ms | 0/0 |
| panel facilitators (manager) | 200/200 | 35 | 22 | 984.8 kB | 750.9 kB | 0.76× | 173.9 kB | 80.5 kB | 481.3 kB | 430.7 kB | 255.9 kB | 207.2 kB | 220 ms | 132 ms | 1/0 |
| event page (signed in) | 200/200 | 45 | 34 | 943.0 kB | 862.6 kB | 0.91× | 114.3 kB | 58.5 kB | 525.7 kB | 562.0 kB | 256.9 kB | 207.2 kB | 184 ms | 116 ms | 1/0 |

## Web vitals under throttling

Headless Chromium, 1280×720, CPU slowed 4×, network 150 ms latency and 1.6 Mbit/s down, responses gzip-compressed by a proxy in front of the server as the production edge does, cache empty, median of 3 runs. LCP and CLS are read after load; INP is the slowest of the scripted interactions on that page (theme switch everywhere; filters, search, rooms tab and session dialog on event pages). `steps` is performed/scripted; a step whose control a server does not render is skipped.

| Page | old LCP | new LCP | ratio | old CLS | new CLS | old INP | new INP | ratio | steps old/new |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| events feed (crew sphere root) | 1496 ms | 968 ms | 0.65× | 0.0009 | 0.0007 | 88 ms | 88 ms | 1.00× | 2/2 · 2/2 |
| landing (root sphere, anonymous) | 1856 ms | 1776 ms | 0.96× | 0.0001 | 0.0004 | 320 ms | 240 ms | 0.75× | 2/2 · 2/2 |
| event page (3 sessions) | 940 ms | 808 ms | 0.86× | 0.0023 | 0.0022 | 216 ms | 328 ms | 1.52× | 7/10 · 7/10 |
| event page (dense, 100+ sessions) | 1284 ms | 984 ms | 0.77× | 0.2674 | 0.2655 | 680 ms | 664 ms | 0.98× | 10/10 · 10/10 |
| proposal wizard entry | 860 ms | 708 ms | 0.82× | 0.0014 | 0.0013 | 144 ms | 112 ms | 0.78× | 2/2 · 2/2 |
| about | 880 ms | 708 ms | 0.80× | 0 | 0 | 128 ms | 112 ms | 0.88× | 2/2 · 2/2 |
| panel facilitators (manager) | 864 ms | 744 ms | 0.86× | 0.0046 | 0.0044 | 208 ms | 200 ms | 0.96× | 2/2 · 2/2 |
| event page (signed in) | 944 ms | 760 ms | 0.81× | 0.0019 | 0.0017 | 200 ms | 176 ms | 0.88× | 9/10 · 9/10 |

## Acceptance: the existing Playwright suite

Baseline (Django) run finished 2026-12-05T20:27:47.755Z; new-server run finished 2026-12-05T16:35:48.065Z. In-slice spec files: 65 of 65.

| Scope | old passed/failed/skipped | new passed/failed/skipped |
| --- | --- | --- |
| In slice | 397/4/0 | 282/45/74 |
| Whole suite | 397/4/0 | 282/45/74 |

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
| whole application (all source, templates, client; tests excluded) | 1246 | 131267 | 925 | 85252 | 0.65× |
| events feed page | 7 | 301 | 11 | 746 | 2.48× |
| event page (programme, schedule, rooms, session cards) | 38 | 4888 | 35 | 11323 | 2.32× |
| enrollment (enroll page, offers, waitlist promotion, anonymous enrollment) | 17 | 4584 | 64 | 7771 | 1.70× |
| proposal wizard (propose a session) | 17 | 2425 | 35 | 7609 | 3.14× |
| organiser panel core (shell, tracks, facilitators, proposals, accept) | 32 | 6278 | 79 | 12837 | 2.04× |
