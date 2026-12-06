import path from "node:path";

import { harnessPaths } from "./paths.ts";
import { timestamp } from "./playwright-run.ts";
import { reportFailure, runAgainst, summaryLine } from "./session.ts";

const [first, ...rest] = process.argv.slice(2);

const targetFlags = { "--baseline": "baseline", "--rust": "rust" } as const;

const flagged =
  first === "--baseline" || first === "--rust" ? targetFlags[first] : undefined;

const args = (flagged === undefined ? [first, ...rest] : rest).filter(
  (arg): arg is string => arg !== undefined && arg !== "--"
);

const target = flagged ?? "new";

const resultsDirectory = path.join(
  harnessPaths.results,
  "e2e",
  `${timestamp()}-${target}`
);

try {
  const result = await runAgainst(target, args, resultsDirectory);

  process.stdout.write(`\n${summaryLine(target, result)}\n`);
  process.exitCode = result.run.exitCode;
} catch (error) {
  reportFailure(error instanceof Error ? error : new Error(String(error)));
}
