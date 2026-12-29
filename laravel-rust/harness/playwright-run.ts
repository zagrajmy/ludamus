import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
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

// NOTE: Bloodwright 0.1.4 cannot run these specs against the Rust server, and
// panel/timetable lose serial state on Django too. Playwright still can, so
// the suite keeps them rather than skipping or weakening them.
const PLAYWRIGHT_ONLY = [
  "event-schedule-views.spec.ts",
  "nav-progress.spec.ts",
  "discord-proposal.auth.spec.ts",
  "panel.spec.ts",
  "timetable.spec.ts",
  "parley-thread.auth.spec.ts",
  "board.auth.spec.ts",
  "capacity-promotion.auth.spec.ts",
  "confirmations.spec.ts",
  "dashboard.auth.spec.ts",
  "enroll-tally.auth.spec.ts",
  "event-deletion.auth.spec.ts",
  "facilitator-guild.spec.ts",
  "facilitator-merge-target.spec.ts",
  "failed-save-notice.spec.ts",
  "field-max-length.auth.spec.ts",
  "guild-roster.spec.ts",
  "guilds.spec.ts",
  "markdown-editor.auth.spec.ts",
  "notifications-history.auth.spec.ts",
  "panel-crud.spec.ts",
  "parley.auth.spec.ts",
  "party-leader-enrollment.auth.spec.ts",
  "party-list-dialogs.auth.spec.ts",
  "print-page.spec.ts",
  "private-track-holder.auth.spec.ts",
  "profile-verification.auth.spec.ts",
  "promotion.auth.spec.ts",
  "proposal-accept.spec.ts",
  "resign-after-close.auth.spec.ts",
  "signup-age.auth.spec.ts",
  "sphere-invitations.auth.spec.ts",
  "uncategorized-proposal.spec.ts",
  "write-in-fields.spec.ts",
] as const;

const PLAYWRIGHT_ONLY_PATTERN = PLAYWRIGHT_ONLY.map((name) => name.replaceAll(".", "\\.")).join(
  "|",
);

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

const isFlag = (arg: string | undefined, name: string) =>
  arg === name || arg?.startsWith(`${name}=`) === true;

const withoutFlags = (args: readonly string[], names: readonly string[]) =>
  args.filter(
    (arg, index) => !names.some((name) => isFlag(arg, name) || isFlag(args[index - 1], name)),
  );

const shardOf = (args: readonly string[]) => {
  const joined = args.find((arg) => arg.startsWith("--shard="));
  if (joined !== undefined) return joined.slice("--shard=".length);
  const index = args.indexOf("--shard");
  return index >= 0 ? args[index + 1] : undefined;
};

const namesSpec = (args: readonly string[]) => args.some((arg) => arg.includes(".spec.ts"));

const namedPlaywrightOnly = (args: readonly string[]) =>
  PLAYWRIGHT_ONLY.filter((name) => args.some((arg) => arg.includes(name)));

const namedBloodwright = (args: readonly string[]) =>
  args.filter(
    (arg) => arg.includes(".spec.ts") && !PLAYWRIGHT_ONLY.some((name) => arg.includes(name)),
  );

const runsPlaywrightOnly = (args: readonly string[]) => {
  if (args.includes("--last-failed")) return true;
  if (namesSpec(args)) return namedPlaywrightOnly(args).length > 0;
  const shard = shardOf(args);
  return shard === undefined || shard.startsWith("1/");
};

const runsBloodwright = (args: readonly string[]) =>
  !namesSpec(args) || namedBloodwright(args).length > 0;

type Json = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const mergeReports = (leftFile: string, rightFile: string, into: string) => {
  const left: unknown = JSON.parse(readFileSync(leftFile, "utf-8"));
  const right: unknown = JSON.parse(readFileSync(rightFile, "utf-8"));
  if (!isRecord(left) || !isRecord(right)) {
    throw new HarnessError("A runner wrote a JSON report that is not an object.");
  }
  const leftSuites = Array.isArray(left.suites) ? left.suites : [];
  const rightSuites = Array.isArray(right.suites) ? right.suites : [];
  const leftErrors = Array.isArray(left.errors) ? left.errors : [];
  const rightErrors = Array.isArray(right.errors) ? right.errors : [];
  const leftStats = isRecord(left.stats) ? left.stats : {};
  const rightStats = isRecord(right.stats) ? right.stats : {};
  const add = (key: string) => {
    const a = leftStats[key];
    const b = rightStats[key];
    return (typeof a === "number" ? a : 0) + (typeof b === "number" ? b : 0);
  };

  writeFileSync(
    into,
    JSON.stringify({
      ...left,
      suites: [...leftSuites, ...rightSuites],
      errors: [...leftErrors, ...rightErrors],
      stats: {
        ...leftStats,
        duration: add("duration"),
        expected: add("expected"),
        unexpected: add("unexpected"),
        flaky: add("flaky"),
        skipped: add("skipped"),
      },
    }),
  );
};

const runRunner = async ({
  binary,
  args,
  environment,
}: {
  readonly binary: string;
  readonly args: readonly string[];
  readonly environment: NodeJS.ProcessEnv;
}) => {
  const child = spawn(binary, ["test", "--config", HARNESS_CONFIG, ...args], {
    cwd: harnessPaths.e2e,
    env: environment,
    stdio: "inherit",
  });

  await once(child, "exit");

  return child.exitCode ?? SIGNALLED_EXIT;
};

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
  if (!existsSync(harnessPaths.bloodwright)) {
    throw new HarnessError(
      `${harnessPaths.bloodwright} is missing. Run \`mise run test:e2e:install:node\` from the repo root.`,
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

  const reportFile = path.join(resultsDirectory, "report.json");
  let exitCode = 0;
  let wroteBloodwright = false;

  if (runsBloodwright(selected)) {
    if (!existsSync(harnessPaths.bloodwright)) {
      throw new HarnessError(
        `${harnessPaths.bloodwright} is missing. Run \`mise run test:e2e:install:node\` from the repo root.`,
      );
    }

    const bloodwrightArgs = namesSpec(selected)
      ? [
          ...withoutFlags(selected, ["--shard"]).filter((arg) => !arg.includes(".spec.ts")),
          ...namedBloodwright(selected),
          `--grep-invert=${PLAYWRIGHT_ONLY_PATTERN}`,
        ]
      : [...selected, `--grep-invert=${PLAYWRIGHT_ONLY_PATTERN}`];
    const bloodwrightCode = await runRunner({
      binary: harnessPaths.bloodwright,
      args: withDefaultProjects(bloodwrightArgs),
      environment,
    });
    if (bloodwrightCode !== 0) exitCode = bloodwrightCode;
    if (existsSync(reportFile)) {
      renameSync(reportFile, path.join(resultsDirectory, "report-bloodwright.json"));
      wroteBloodwright = true;
    }
  }

  if (runsPlaywrightOnly(selected)) {
    if (!existsSync(harnessPaths.playwright)) {
      throw new HarnessError(
        `${harnessPaths.playwright} is missing. Run \`mise run test:e2e:install:node\` from the repo root.`,
      );
    }

    const playwrightFiles = namesSpec(selected)
      ? namedPlaywrightOnly(selected)
      : PLAYWRIGHT_ONLY.map((name) => path.join("tests", name));
    const playwrightArgs = [
      ...withoutFlags(selected, ["--shard", "--grep-invert"]).filter(
        (arg) => !arg.includes(".spec.ts"),
      ),
      ...playwrightFiles,
      ...(selected.includes("--last-failed") ? ["--pass-with-no-tests"] : []),
    ];
    const playwrightCode = await runRunner({
      binary: harnessPaths.playwright,
      args: withDefaultProjects(playwrightArgs),
      environment,
    });
    if (playwrightCode !== 0) exitCode = playwrightCode;
    if (existsSync(reportFile)) {
      renameSync(reportFile, path.join(resultsDirectory, "report-playwright.json"));
    }
  }

  const bloodwrightReport = path.join(resultsDirectory, "report-bloodwright.json");
  const playwrightReport = path.join(resultsDirectory, "report-playwright.json");
  if (wroteBloodwright && existsSync(playwrightReport)) {
    mergeReports(bloodwrightReport, playwrightReport, reportFile);
  } else if (wroteBloodwright) {
    renameSync(bloodwrightReport, reportFile);
  } else if (existsSync(playwrightReport)) {
    renameSync(playwrightReport, reportFile);
  }

  return {
    exitCode,
    reportFile,
    resultsDirectory,
  };
};
