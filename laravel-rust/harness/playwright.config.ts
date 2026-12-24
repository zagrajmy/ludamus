import path from "node:path";

import { harnessPaths } from "./paths.ts";

type Config = Readonly<Record<string, unknown>>;

const isConfig = (value: unknown): value is Config => typeof value === "object" && value !== null;

const loaded: unknown = await import(harnessPaths.playwrightConfig);

if (!isConfig(loaded) || !isConfig(loaded.default)) {
  throw new TypeError(`${harnessPaths.playwrightConfig} has no default export.`);
}

// NOTE: loaded as CommonJS, the config arrives as the default export's own `default`.
const base = isConfig(loaded.default.default) ? loaded.default.default : loaded.default;

const resultsDirectory = process.env.E2E_RESULTS_DIR ?? path.join(harnessPaths.results, "adhoc");

const baseUse = isConfig(base.use) ? base.use : {};

const projects = Array.isArray(base.projects) ? base.projects.filter(isConfig) : [];

// NOTE: these run one test after another on one worker. Started last, as their names sort, they
// kept a shard going for most of a minute with its other workers idle. Projects start in the order
// listed, so theirs comes first, then the signed-in specs, whose tests are the longer ones.
const SERIAL = /\/(?:panel|timetable)\.spec\.ts$/u;

const serialFirst = (): readonly Config[] => {
  const chromium = projects.find((project) => project.name === "chromium");

  return [
    { ...chromium, name: "chromium-serial", testMatch: SERIAL },
    ...projects.filter((project) => project !== chromium),
    { ...chromium, testIgnore: [chromium?.testIgnore, SERIAL].flat() },
  ];
};

export default {
  ...base,
  globalSetup: path.join(harnessPaths.e2e, "global-setup.ts"),
  globalTeardown: path.join(harnessPaths.e2e, "global-teardown.ts"),
  outputDir: path.join(resultsDirectory, "artifacts"),
  reporter: [["line"], ["json", { outputFile: path.join(resultsDirectory, "report.json") }]],
  // NOTE: the rollout's own specs (harness/specs) need two backends, so they live outside the suite.
  testDir: process.env.E2E_SPECS_DIR ?? harnessPaths.specs,
  // NOTE: a trace costs every test about a quarter more time, so failures get theirs from a second
  // run (traced-rerun.ts).
  use: { ...baseUse, trace: "off" },
  projects: process.env.E2E_SERIAL_FIRST === "1" ? serialFirst() : projects,
  webServer: undefined,
};
