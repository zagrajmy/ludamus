#!/usr/bin/env bash

set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"

# The pinned Bloodwright runner and @playwright/test sit in tests/e2e's
# optionalDependencies, which `mise run pr-fix` prunes (aube install
# --no-optional). test:e2e:prep reinstalls them, but prep runs inside
# the runner's own webServer command — under the runner that already needs the
# package — so from a pruned tree the runner either cannot start or has the
# package swapped underneath it. Restore the deps before the runner starts; it
# is a no-op on an installed tree.
(cd "$repo_root" && aube install)

# NOTE: Bloodwright 0.1.4 cannot run these specs. Playwright still can, so the
# suite keeps them rather than skipping or weakening them.
# - event-schedule-views.spec.ts: scrollIntoViewIfNeeded resets the room-lanes
#   horizontal scroll, so the Space-drag pan starts at scrollLeft 0.
# - nav-progress.spec.ts: locator queries hang with "Browser response timeout"
#   while a navigation is aborted.
# - discord-proposal.auth.spec.ts: toBeVisible fails when getByText matches
#   more than one node. Playwright's assertion accepts that page.
# - panel.spec.ts and timetable.spec.ts: serial suites lose the names earlier
#   tests stored, so later locators see hasText "".
# - parley-thread.auth.spec.ts: typing and disconnect checks fail on CI.
playwright_only=(
  tests/event-schedule-views.spec.ts
  tests/nav-progress.spec.ts
  tests/discord-proposal.auth.spec.ts
  tests/panel.spec.ts
  tests/timetable.spec.ts
  tests/parley-thread.auth.spec.ts
)
playwright_only_pattern='event-schedule-views\.spec\.ts|nav-progress\.spec\.ts|discord-proposal\.auth\.spec\.ts|panel\.spec\.ts|timetable\.spec\.ts|parley-thread\.auth\.spec\.ts'

named_specs=0
named_playwright=()
named_bloodwright=()
forward=()
shard=""
prev=""
for arg in "$@"; do
  if [ "$prev" = "--shard" ]; then
    shard="$arg"
  elif [[ "$arg" == --shard=* ]]; then
    shard="${arg#--shard=}"
  fi
  if [[ "$arg" != -* && "$arg" == *spec.ts* ]]; then
    named_specs=1
    if [[ "$arg" =~ $playwright_only_pattern ]]; then
      named_playwright+=("$arg")
    else
      named_bloodwright+=("$arg")
    fi
  else
    forward+=("$arg")
  fi
  prev="$arg"
done

run_playwright_only=0
if [ "$named_specs" -eq 1 ]; then
  if [ "${#named_playwright[@]}" -gt 0 ]; then
    run_playwright_only=1
  fi
elif [ -z "$shard" ] || [[ "$shard" == 1/* ]]; then
  run_playwright_only=1
fi

status=0
if [ "$named_specs" -eq 0 ] || [ "${#named_bloodwright[@]}" -gt 0 ]; then
  bloodwright_args=(--grep-invert "$playwright_only_pattern")
  if [ "$named_specs" -eq 1 ]; then
    bloodwright_args+=("${named_bloodwright[@]}")
  fi
  bloodwright_args+=("${forward[@]}")
  npx bloodwright test "${bloodwright_args[@]}" || status=$?
fi

if [ "$run_playwright_only" -eq 1 ]; then
  playwright_args=()
  playwright_prev=""
  for arg in "${forward[@]}"; do
    if [ "$playwright_prev" = "--shard" ]; then
      playwright_prev=""
      continue
    fi
    if [[ "$arg" == --shard || "$arg" == --shard=* ]]; then
      playwright_prev="$arg"
      continue
    fi
    playwright_args+=("$arg")
    playwright_prev="$arg"
  done
  if [ "$named_specs" -eq 1 ]; then
    playwright_args=("${named_playwright[@]}" "${playwright_args[@]}")
  else
    playwright_args=("${playwright_only[@]}" "${playwright_args[@]}")
  fi
  npx playwright test "${playwright_args[@]}" || status=$?
fi

if [ "$status" -eq 0 ]; then
  coverage report --rcfile="$repo_root/pyproject.toml"
fi
exit "$status"
