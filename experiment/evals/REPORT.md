# Evals: Django (old) vs rat-stack + Foldkit (new)

Same seeded database (`dev.e2e.sqlite3`), same machine, same port, one process each (Django: gunicorn 1 worker × 2 threads with WhiteNoise; new: one Node process). Numbers come from `mise run experiment:evals`; rerun it to refresh this file. A ratio below 1 means the new app is smaller or faster.

_Benchmarks have not been run yet (`bench-old.json` / `bench-new.json` missing)._

## Acceptance: the existing Playwright suite

Baseline (Django) run finished 2026-10-31T21:27:42.230Z; new-server run finished 2026-10-30T19:57:47.972Z. In-slice spec files: 55 of 101.

| Scope       | old passed/failed/skipped | new passed/failed/skipped |
| ----------- | ------------------------- | ------------------------- |
| In slice    | 363/1/0                   | 10/4/0                    |
| Whole suite | 605/4/1                   | 10/4/0                    |

Per file: see `evals/results/e2e-matrix.md`.

## Differential tests of the ported rules

Hypothesis-generated cases exported from the Python rules and replayed through the TypeScript port.

| Rule                      | cases | mismatches |
| ------------------------- | ----: | ---------: |
| carried_answers           |    56 |          0 |
| client_ip                 |   382 |          0 |
| day_turnover              |   289 |          0 |
| desired_state_requests    |   272 |          0 |
| details_form              |   319 |          0 |
| distinct_recipients       |   300 |          0 |
| durations                 |   488 |          0 |
| enrollment_policy         |   286 |          0 |
| field_answers             |   296 |          0 |
| field_requirements        |   300 |          0 |
| field_validation          |   397 |          0 |
| fill_freed_seats          |   377 |          0 |
| is_valid_window_period    |   300 |          0 |
| membership_lookup         |   157 |          0 |
| offer_resolution          |   150 |          0 |
| personal_form             |   397 |          0 |
| process_enrollments       |   389 |          0 |
| proposal_slug             |   397 |          0 |
| select_promotable_parties |   374 |          0 |
| viewer_access             |   290 |          0 |
| window_eligibility        |   293 |          0 |

## Code size

Non-blank lines. The whole-application row compares a complete product with a slice and is there for scale only; the per-page rows compare like with like.

| Area | old files | old lines | new files | new lines | ratio |
| --- | --: | --: | --: | --: | --: |
| whole application (all source, templates, client; tests excluded) | 1246 | 131267 | 409 | 58446 | 0.45× |
| events feed page | 7 | 301 | 10 | 701 | 2.33× |
| event page (programme, schedule, rooms, session cards) | 38 | 4888 | 30 | 9970 | 2.04× |
| enrollment (enroll page, offers, waitlist promotion, anonymous enrollment) | 17 | 4584 | 62 | 7626 | 1.66× |
| proposal wizard (propose a session) | 17 | 2425 | 32 | 7596 | 3.13× |
| organiser panel core (shell, tracks, facilitators, proposals, accept) | 32 | 6278 | 76 | 12259 | 1.95× |
