import path from "node:path";

import { harnessPaths } from "./paths.ts";
import { timestamp } from "./playwright-run.ts";
import { reportFailure, runAgainst, summaryLine } from "./session.ts";

const target = "rust";
const args = process.argv.slice(2);
if (args[0] === "--rust") args.shift();
if (args[0] === "--") args.shift();

const resultsDirectory = path.join(harnessPaths.results, `${timestamp()}-${target}`);

try {
  const result = await runAgainst(target, args, resultsDirectory);

  process.stdout.write(`\n${summaryLine(target, result)}\n`);
  process.exitCode = result.run.exitCode;
} catch (error) {
  reportFailure(error instanceof Error ? error : new Error(String(error)));
}
