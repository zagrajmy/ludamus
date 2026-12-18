// Runs the repo's Playwright specs (tests/e2e) against the Laravel Rust server, or with
// --baseline against Django for comparison:
//   node laravel-rust/harness/e2e.ts [--baseline] [playwright arguments]
import path from "node:path";

import { harnessPaths } from "./paths.ts";
import { timestamp } from "./playwright-run.ts";
import { reportFailure, runAgainst, summaryLine } from "./session.ts";

const targetFlags = { "--baseline": "baseline", "--rust": "rust" } as const;

const isTargetFlag = (arg: string | undefined): arg is keyof typeof targetFlags =>
  arg !== undefined && arg in targetFlags;

const [first, ...rest] = process.argv.slice(2);

const target = isTargetFlag(first) ? targetFlags[first] : "rust";

const args = (isTargetFlag(first) ? rest : [first, ...rest]).filter(
  (arg): arg is string => arg !== undefined && arg !== "--",
);

const resultsDirectory = path.join(harnessPaths.results, `${timestamp()}-${target}`);

try {
  const result = await runAgainst(target, args, resultsDirectory);

  process.stdout.write(`\n${summaryLine(target, result)}\n`);
  process.exitCode = result.run.exitCode;
} catch (error) {
  reportFailure(error instanceof Error ? error : new Error(String(error)));
}
