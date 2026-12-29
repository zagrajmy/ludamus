import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";

import { runPlaywright } from "./playwright-run.ts";

const TRACED_AT_MOST = 5;

const isFlag = (arg: string | undefined, name: string) =>
  arg === name || arg?.startsWith(`${name}=`) === true;

// NOTE: a shard of the failures would leave most of them out.
const withoutShard = (args: readonly string[]) =>
  args.filter((arg, index) => !isFlag(arg, "--shard") && args[index - 1] !== "--shard");

/**
 * Runs what just failed once more, with a trace, for whoever reads the failure. The first run's
 * result stands: a test that passes here still failed.
 */
export const traceFailures = async (
  args: readonly string[],
  resultsDirectory: string,
  serverEnvironment: NodeJS.ProcessEnv,
): Promise<void> => {
  // NOTE: this run would empty a chosen output directory of the first run's artifacts.
  if (args.some((arg) => isFlag(arg, "--trace") || isFlag(arg, "--output"))) {
    return;
  }

  process.stdout.write("\nRunning the failures again for their traces; the result above stands.\n");

  const tracedDirectory = path.join(resultsDirectory, "traced");
  const playwrightLastRun = path.join(resultsDirectory, "artifacts", ".last-run.json");
  if (existsSync(playwrightLastRun)) {
    mkdirSync(path.join(tracedDirectory, "artifacts"), { recursive: true });
    copyFileSync(playwrightLastRun, path.join(tracedDirectory, "artifacts", ".last-run.json"));
  }

  await runPlaywright(
    [
      ...withoutShard(args),
      "--last-failed",
      `--last-failed-file=${path.join(resultsDirectory, "artifacts", ".blood-last-run.json")}`,
      `--max-failures=${TRACED_AT_MOST}`,
      "--trace=on",
    ],
    tracedDirectory,
    serverEnvironment,
  );
};
