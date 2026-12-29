import { defineConfig, devices } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const repoRoot = path.resolve(__dirname, "..", "..");

const loadEnv = (filePath: string) => {
  if (!fs.existsSync(filePath)) return;

  const content = fs.readFileSync(filePath, "utf8");
  for (const rawLine of content.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const [key, ...valueParts] = line.split("=");
    if (!key || process.env[key] !== undefined) continue;
    process.env[key] = valueParts.join("=");
  }
};

loadEnv(path.join(repoRoot, ".env.e2e"));

const BASE_URL = process.env.E2E_BASE_URL ?? `http://localhost:8000`;

// Sandboxed dev/CI containers that mandate an egress proxy (see
// docs/agents/sandbox.md) export HTTPS_PROXY for regular processes like curl
// or node's fetch, but Playwright-launched browsers don't pick that up on
// their own — an external request (e.g. posthog ingestion, when enabled)
// just hangs instead of failing fast, which can even block Firefox's
// domcontentloaded. The app's pages themselves make no external requests
// since the Outfit font moved in-repo (client/src/fonts). Passing the proxy
// through here is a no-op wherever it isn't set, e.g. real CI with normal
// outbound internet access.
const proxyServer = process.env.HTTPS_PROXY ?? process.env.https_proxy;
if (proxyServer) process.env.MOZ_DISABLE_CONTENT_SANDBOX ??= "1";

const WEB_COMMAND = "mise run test:e2e:prep && exec mise run test:e2e:serve";

const isCI = !!process.env.CI;
const skipWebkit = !!process.env.E2E_SKIP_WEBKIT;
const chromiumSandbox = process.env.E2E_CHROMIUM_SANDBOX === "1";
// NOTE: Playwright turns chromiumSandbox: false into --no-sandbox. Bloodwright
// ignores chromiumSandbox and leaves Chromium's sandbox on, which GitHub's
// Ubuntu runners deny unless CI lifts the AppArmor restriction. Pass the
// switch on Chromium projects so both runners launch on those hosts.
const chromiumLaunchOptions = {
  chromiumSandbox,
  ...(chromiumSandbox ? {} : { args: ["--no-sandbox"] }),
};

// CI runs the projects as three groups, each sharded on its own, so a shard's
// share is one kind of work and the split stays even. "rest" is every project
// the other two groups do not name: a project added below lands there rather
// than in no group.
const projectGroup = process.env.E2E_PROJECT_GROUP;
const inProjectGroup = ({ name }: { name?: string }) => {
  switch (projectGroup) {
    case undefined:
    case "":
      return true;
    case "chromium":
    case "firefox":
      return name === projectGroup;
    case "rest":
      return name !== "chromium" && name !== "firefox";
    default:
      throw new Error(`Unknown E2E_PROJECT_GROUP "${projectGroup}"`);
  }
};

// Set before webServerEnv is built, so the runner and the server it starts
// agree on whether this run measures coverage.
process.env.COVERAGE_FILE ??= path.join(repoRoot, ".coverage.e2e");

const webServerEnv: Record<string, string> = Object.fromEntries(
  Object.entries(process.env).filter(
    (entry): entry is [string, string] => typeof entry[1] === "string",
  ),
);

export default defineConfig({
  testDir: "./tests",
  globalSetup: "./global-setup.ts",
  globalTeardown: "./global-teardown.ts",
  outputDir: "test-results",
  /* Timeout per test */
  timeout: 120 * 1000,
  expect: {
    timeout: 10 * 1000,
  },
  /* Run tests in files in parallel */
  fullyParallel: true,
  /* Fail the build on CI if you accidentally left test.only in the source code. */
  forbidOnly: isCI,
  /* Retry on CI only */
  retries: isCI ? 2 : 0,
  /* Opt out of parallel tests on CI. */
  workers: isCI ? 2 : undefined,
  /* Reporter to use */
  reporter: isCI
    ? [["github"], ["html", { open: "never" }]]
    : [["line"], ["html", { open: "never" }]],
  /* Shared settings for all the projects below. */
  use: {
    baseURL: BASE_URL,
    locale: "en-US",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: isCI ? "retain-on-failure" : "on-first-retry",
    // NOTE: Playwright passes --no-sandbox to Chromium unless told otherwise.
    // Opt-in, because most hosts cannot give Chromium its sandbox: dev
    // containers and Ubuntu 23.10+ (GitHub's runners included) deny
    // unprivileged user namespaces, and Chromium refuses to sandbox as root,
    // which is how docker/verification.Dockerfile runs. CI lifts the AppArmor
    // restriction and sets the flag. Chromium projects add --no-sandbox when
    // the flag is off, because Bloodwright does not read chromiumSandbox.
    launchOptions: { chromiumSandbox },
    ...(proxyServer
      ? {
          proxy: {
            server: proxyServer,
            // The proxy only fronts external egress; localhost (the app
            // under test) and 127.0.0.1 must bypass it. The suffix entry
            // covers the per-sphere hosts the multi-tenant specs use
            // (another.localhost), which the bare `localhost` entry does
            // not cover; the leading-dot form is the one Firefox's
            // no_proxies_on also understands.
            bypass: "localhost,.localhost,127.0.0.1",
          },
        }
      : {}),
  },
  /* Configure projects for major browsers */
  projects: [
    {
      name: "chromium",
      testIgnore: /.*\.auth\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], launchOptions: chromiumLaunchOptions },
    },
    {
      name: "firefox",
      // Specs that mutate shared seed data are pinned to chromium only, so a
      // second project's copy can't run concurrently against the same event
      // (the suite shares one seeded DB across projects).
      testIgnore: [
        /.*\.auth\.spec\.ts/,
        /panel\.spec\.ts/,
        /panel-crud\.spec\.ts/,
        /panel-tickets\.spec\.ts/,
        /ticket-guest\.spec\.ts/,
        /facilitator-guild\.spec\.ts/,
        /guilds\.spec\.ts/,
        /panel-tracks\.spec\.ts/,
        /guild-roster\.spec\.ts/,
        /facilitator-merge\.spec\.ts/,
        /facilitator-merge-target\.spec\.ts/,
        /confirmations\.spec\.ts/,
        /timetable\.spec\.ts/,
        /timetable-conflict-count\.spec\.ts/,
        /timetable-problems\.spec\.ts/,
        /cover-images\.spec\.ts/,
        /event-maps\.spec\.ts/,
        /sphere-logo\.spec\.ts/,
        /anonymous-proposal\.spec\.ts/,
        /uncategorized-proposal\.spec\.ts/,
        /proposal-delete-restore\.spec\.ts/,
        /proposal-accept\.spec\.ts/,
        /write-in-fields\.spec\.ts/,
        /anonymous-enrollment\.spec\.ts/,
        /proposal-bulk-review\.spec\.ts/,
        /panel-enrollment-window\.spec\.ts/,
        /timetable-publish\.spec\.ts/,
        // Read-only but chains several full navigations of the heavy print
        // preview; Firefox's slow loads make it time out where Chromium fits
        // comfortably. print-page.spec.ts keeps Firefox coverage of the page.
        /print-flow\.spec\.ts/,
      ],
      use: {
        ...devices["Desktop Firefox"],
        // In sandboxed dev containers the runtime denies unprivileged user
        // namespaces, so every Firefox content process dies on startup
        // ("Sandbox: writing /proc/self/uid_map: EACCES", then SIGSEGV) and
        // newPage() hangs until the test times out — whichever spec happens
        // to run first is the one that "fails". The kernel sysctls still
        // report userns as allowed, so there is nothing to feature-detect;
        // gate on the sandbox's egress proxy — the same `proxyServer`
        // signal `use.proxy` reads above. Real CI (no HTTPS_PROXY) keeps
        // Firefox's content sandbox on.
        ...(proxyServer
          ? { launchOptions: { env: { ...process.env, MOZ_DISABLE_CONTENT_SANDBOX: "1" } } }
          : {}),
      },
    },
    ...(skipWebkit
      ? []
      : [
          {
            name: "webkit",
            // Selected by filename, so what a spec needs is visible in the
            // tree rather than in a tag inside it. Additive, unlike
            // chromium-auth's .auth.spec.ts: the desktop projects match every
            // spec, so these run there too — the suffix names the engine a
            // spec *needs*, not the only one it gets.
            //
            // This is WebKit with an iPhone's viewport and nothing else of a
            // phone: no browser chrome, so no toolbar to collapse and no visual
            // viewport that disagrees with the layout one. Anything that needs
            // *those* is a device test and belongs in scripts/ios-regressions
            // as a .ios.test.ts, which drives real Safari on a simulator.
            testMatch: /.*\.webkit\.spec\.ts/,
            use: { ...devices["iPhone 14 Pro"] },
          },
        ]),
    /* Authenticated browser for profile/user tests */
    {
      name: "chromium-auth",
      testMatch: /.*\.auth\.spec\.ts/,
      use: {
        ...devices["Desktop Chrome"],
        launchOptions: chromiumLaunchOptions,
        storageState: path.join(__dirname, ".auth-state.json"),
      },
    },
  ].filter(inProjectGroup),
  webServer: [
    {
      command: WEB_COMMAND,
      url: BASE_URL,
      env: webServerEnv,
      reuseExistingServer: !isCI,
      timeout: 180 * 1000,
      stdout: "pipe",
      stderr: "pipe",
      cwd: repoRoot,
      gracefulShutdown: { signal: "SIGTERM", timeout: 5000 },
    },
  ],
});
