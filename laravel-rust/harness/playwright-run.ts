import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";

import { readEnvFile } from "./env-file.ts";
import { harnessPaths } from "./paths.ts";
import { BASE_URL, HarnessError } from "./servers.ts";
import { withBalancedShard } from "./shard.ts";
import { refreshSignupSeed } from "./signup-seed.ts";

/** In the order they start: playwright.config.ts says why. */
export const DEFAULT_PROJECTS = ["chromium-serial", "chromium-auth", "chromium"] as const;

const SIGNALLED_EXIT = 128;

const HARNESS_CONFIG = path.join(import.meta.dirname, "playwright.config.ts");

export const timestamp = () =>
  new Date()
    .toISOString()
    .replaceAll(":", "-")
    .replace(/\.\d+Z$/u, "Z");

const namesProject = (args: readonly string[]) =>
  args.some((arg) => arg === "--project" || arg.startsWith("--project="));

const withDefaultProjects = (args: readonly string[]) =>
  namesProject(args)
    ? args
    : [...args, ...DEFAULT_PROJECTS.map((project) => `--project=${project}`)];

export interface PlaywrightRun {
  readonly exitCode: number;
  readonly reportFile: string;
  readonly resultsDirectory: string;
}

export const runPlaywright = async (
  args: readonly string[],
  resultsDirectory: string,
  serverEnvironment: NodeJS.ProcessEnv = {},
): Promise<PlaywrightRun> => {
  if (!existsSync(harnessPaths.playwright)) {
    throw new HarnessError(
      `${harnessPaths.playwright} is missing. Run \`mise run test:e2e:install:node\` from the repo root.`,
    );
  }

  mkdirSync(resultsDirectory, { recursive: true });

  // NOTE: the specs sign Stripe webhooks with this secret. Playwright's own
  // .env.e2e loader keeps the quotes around a value, so the servers and the
  // specs would hold different secrets; mise exports the file unquoted.
  const file = readEnvFile(harnessPaths.e2eEnv);
  const selected = withBalancedShard(args);
  if (
    process.env.GITHUB_ACTIONS === "true" &&
    !selected.includes("--last-failed") &&
    selected.some((arg) => arg.includes("signup-age"))
  ) {
    const secret = file.get("SECRET_KEY");
    if (!secret) throw new HarnessError("The e2e seed requires SECRET_KEY.");
    refreshSignupSeed(secret, process.env.E2E_DATABASE_URL);
  }
  // NOTE: tests/e2e/coverage.ts collects only into a file of this name.
  const coverage = serverEnvironment.E2E_COVERAGE_SITE === undefined ? "disabled" : "e2e";
  const environment: NodeJS.ProcessEnv = {
    STRIPE_CONNECT_WEBHOOK_SECRET: file.get("STRIPE_CONNECT_WEBHOOK_SECRET"),
    ...process.env,
    ...serverEnvironment,
    COVERAGE_FILE: path.join(resultsDirectory, `.coverage.${coverage}`),
    E2E_BASE_URL: BASE_URL,
    E2E_RESULTS_DIR: resultsDirectory,
    E2E_SERIAL_FIRST: namesProject(args) ? "" : "1",
    E2E_SKIP_WEBKIT: "1",
  };

  delete environment.CI;

  const child = spawn(
    harnessPaths.playwright,
    ["test", "--config", HARNESS_CONFIG, ...withDefaultProjects(selected)],
    { cwd: harnessPaths.e2e, env: environment, stdio: "inherit" },
  );

  await once(child, "exit");

  const exitCode = child.exitCode ?? SIGNALLED_EXIT;

  return {
    exitCode,
    reportFile: path.join(resultsDirectory, "report.json"),
    resultsDirectory,
  };
};
