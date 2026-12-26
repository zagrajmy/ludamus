import assert from "node:assert/strict";
import test from "node:test";

import { checkBudget } from "./lint-budget.mjs";

test("accepts a clean run or a lowered warning baseline", () => {
  checkBudget(0, 0, 0);
  checkBudget(12, 12, 12);
  checkBudget(10, 10, 12);
});

test("rejects new warnings, raised limits, stale limits and invalid counts", () => {
  assert.throws(() => checkBudget(13, 12, 12), /13 warnings/);
  assert.throws(() => checkBudget(13, 13, 12), /increase/);
  assert.throws(() => checkBudget(10, 12, 12), /lower/);
  assert.throws(() => checkBudget(0, 0, NaN), /Invalid/);
});
