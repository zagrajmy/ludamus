# Evals: Django (old) vs rat-stack + Foldkit (new)

Same seeded database (`dev.e2e.sqlite3`), same machine, same port, one process each (Django: gunicorn 1 worker × 2 threads with WhiteNoise; new: one Node process). Numbers come from `mise run experiment:evals`; rerun it to refresh this file. A ratio below 1 means the new app is smaller or faster.

## Server latency under load

8 concurrent connections, 8 s per page after 5 warm-up requests. TTFB is time to first byte of the HTML.

| Page | old TTFB p50 | new TTFB p50 | ratio | old p95 | new p95 | old req/s | new req/s | ratio |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| events feed (crew sphere root) `/` | 114 ms | 105 ms | 0.92× | 137 ms | 123 ms | 67 | 74 | 1.10× |
| landing (root sphere, anonymous) `/` | 96 ms | 475 ms | 4.96× | 114 ms | 604 ms | 83 | 16 | 0.20× |
| event page (3 sessions) `/event/autumn-open/` | 248 ms | 416 ms | 1.68× | 283 ms | 490 ms | 32 | 19 | 0.59× |
| event page (dense, 100+ sessions) `/event/kapitularz-2025-anonymized/` | 378 ms | 3123 ms | 8.27× | 462 ms | 5819 ms | 21 | 2 | 0.11× |
| proposal wizard entry `/event/open-mic/session/propose/` | 128 ms | 143 ms | 1.12× | 150 ms | 166 ms | 62 | 55 | 0.88× |
| about `/about/` | 65 ms | 171 ms | 2.62× | 79 ms | 211 ms | 122 | 47 | 0.38× |
| panel facilitators (manager) `/panel/event/frostfire-con/facilitators/` | 322 ms | 420 ms | 1.30× | 401 ms | 523 ms | 24 | 19 | 0.76× |
| event page (signed in) `/event/enroll-states/` | 366 ms | 329 ms | 0.90× | 431 ms | 425 ms | 21 | 23 | 1.12× |

## Page weight and browser timings

Cold load in headless Chromium, cache empty. Transfer bytes include headers.

| Page | old status/new | old requests | new requests | old transfer | new transfer | ratio | old HTML | new HTML | old JS | new JS | old CSS | new CSS | old LCP | new LCP | console errors old/new |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| events feed (crew sphere root) | 200/200 | 24 | 5 | 473.6 kB | 1512.6 kB | 3.19× | 45.7 kB | 21.7 kB | 105.7 kB | 1231.2 kB | 256.0 kB | 207.2 kB | 128 ms | 100 ms | 0/0 |
| landing (root sphere, anonymous) | 200/200 | 26 | 6 | 619.2 kB | 1607.6 kB | 2.60× | 181.1 kB | 96.1 kB | 107.9 kB | 1231.2 kB | 256.0 kB | 207.2 kB | 192 ms | 180 ms | 0/0 |
| event page (3 sessions) | 200/200 | 38 | 5 | 590.7 kB | 1571.5 kB | 2.66× | 125.3 kB | 86.7 kB | 160.8 kB | 1231.2 kB | 257.0 kB | 207.2 kB | 176 ms | 144 ms | 0/0 |
| event page (dense, 100+ sessions) | 200/200 | 37 | 4 | 884.3 kB | 2128.1 kB | 2.41× | 434.1 kB | 658.0 kB | 160.8 kB | 1231.2 kB | 257.0 kB | 207.2 kB | 224 ms | 540 ms | 0/0 |
| proposal wizard entry | 200/200 | 24 | 5 | 449.0 kB | 1502.1 kB | 3.35× | 50.9 kB | 28.8 kB | 109.8 kB | 1234.5 kB | 256.0 kB | 207.2 kB | 120 ms | 104 ms | 0/0 |
| about | 200/200 | 24 | 5 | 466.9 kB | 1518.4 kB | 3.25× | 57.6 kB | 33.6 kB | 105.7 kB | 1231.2 kB | 256.0 kB | 207.2 kB | 116 ms | 124 ms | 0/0 |
| panel facilitators (manager) | 200/200 | 35 | 5 | 987.4 kB | 1561.5 kB | 1.58× | 174.0 kB | 90.7 kB | 483.7 kB | 1231.2 kB | 256.0 kB | 207.2 kB | 192 ms | 148 ms | 1/0 |
| event page (signed in) | 200/200 | 45 | 5 | 949.8 kB | 1542.4 kB | 1.62× | 117.7 kB | 69.1 kB | 528.6 kB | 1231.2 kB | 257.0 kB | 207.2 kB | 200 ms | 172 ms | 1/0 |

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
| whole application (all source, templates, client; tests excluded) | 1246 | 131267 | 439 | 67006 | 0.51× |
| events feed page | 7 | 301 | 10 | 706 | 2.35× |
| event page (programme, schedule, rooms, session cards) | 38 | 4888 | 33 | 11181 | 2.29× |
| enrollment (enroll page, offers, waitlist promotion, anonymous enrollment) | 17 | 4584 | 64 | 7770 | 1.70× |
| proposal wizard (propose a session) | 17 | 2425 | 33 | 7602 | 3.13× |
| organiser panel core (shell, tracks, facilitators, proposals, accept) | 32 | 6278 | 76 | 12806 | 2.04× |
