import type { ChildProcess } from "node:child_process";

import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createWriteStream, existsSync, mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { connect } from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { readEnvFile } from "./env-file.ts";
import { harnessPaths } from "./paths.ts";

export const PORT = 8000;

export const BASE_URL = `http://localhost:${PORT}`;

// "front-door" is the rollout's shape (laravel-rust/RELEASE.md): the Rust server on :8000 in
// front of Django on :8002, over one database.
export type Target = "baseline" | "front-door" | "rust";

export const DJANGO_UPSTREAM_PORT = 8002;

const FLAGS_PORT = 8003;

export type Occupant = "django" | "none" | "rust" | "unknown";

export class HarnessError extends Error {
  override readonly name = "HarnessError";
}

const isListening = async (port: number) => {
  const socket = connect({ host: "127.0.0.1", port });

  try {
    await once(socket, "connect");

    return true;
  } catch {
    return false;
  } finally {
    socket.destroy();
  }
};

const statusOf = async (url: string) => {
  try {
    const response = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
    });

    await response.body?.cancel();

    return response.status;
  } catch {
    return 0;
  }
};

const laravelRustHealthPath = "/up";

export const occupantOf = async (port: number): Promise<Occupant> => {
  if (!(await isListening(port))) {
    return "none";
  }

  const origin = `http://localhost:${port}`;

  if ((await statusOf(`${origin}${laravelRustHealthPath}`)) === 200) {
    return "rust";
  }

  return (await statusOf(`${origin}/healthz/`)) === 200 ? "django" : "unknown";
};

const occupantName = {
  django: "the Django server",
  none: "nothing",
  rust: "the Laravel Rust server",
  unknown: "an unknown process",
} as const;

// NOTE: with E2E_DATABASE_URL (postgres://...) the Rust server reads the seed Django's prep
// made on Postgres (`E2E_DATABASE_URL=... bash laravel-rust/scripts/reseed.sh`) instead of dev.e2e.sqlite3.
const postgresSeed = () => process.env.E2E_DATABASE_URL || undefined;

export const requireSeed = () => {
  const missing = [
    ...(postgresSeed() === undefined ? [harnessPaths.database] : []),
    path.join(harnessPaths.e2e, ".auth-state.json"),
  ].filter((file) => !existsSync(file));

  if (missing.length > 0) {
    throw new HarnessError(
      `The e2e seed is missing (${missing.join(", ")}). Run \`mise run test:e2e:prep\` from the repo root first.`,
    );
  }
};

export const requireDjangoBuild = () => {
  if (!existsSync(path.join(harnessPaths.venvBin, "django-admin"))) {
    throw new HarnessError(
      `${harnessPaths.venvBin}/django-admin is missing. Run \`poetry install\` from the repo root.`,
    );
  }

  if (!existsSync(harnessPaths.djangoViteManifest)) {
    throw new HarnessError(
      `Django's client build is missing (${harnessPaths.djangoViteManifest}): every page would answer 500. Run \`aubr -C src/ludamus/client build\` from the repo root.`,
    );
  }

  if (!existsSync(harnessPaths.djangoVendoredHtmx)) {
    throw new HarnessError(
      `${harnessPaths.djangoVendoredHtmx} is missing: Django's pages would load without htmx. It is git-ignored, so copy it from a checkout that has it.`,
    );
  }
};

export const requireRustBuild = () => {
  const missing = [harnessPaths.rustBinary, harnessPaths.rustManifest, harnessPaths.rustSsr].filter(
    (file) => !existsSync(file),
  );

  if (missing.length > 0) {
    throw new HarnessError(
      `The Laravel Rust build is missing (${missing.join(", ")}). In laravel-rust/, run \`npm run build:ssr\` and \`cargo build --release\`.`,
    );
  }
};

const e2eEnvironment = () => {
  const file = readEnvFile(harnessPaths.e2eEnv);
  const secretKey = file.get("SECRET_KEY");

  if (secretKey === undefined) {
    throw new HarnessError(`${harnessPaths.e2eEnv} has no SECRET_KEY.`);
  }

  return { file, secretKey };
};

// Django's own names for the Postgres seed (edges/settings.py), as reseed.sh exports them.
const djangoDatabaseEnvironment = () => {
  const postgres = postgresSeed();

  if (postgres === undefined) {
    return {};
  }

  const url = new URL(postgres);

  return {
    DB_HOST: url.hostname,
    DB_NAME: decodeURIComponent(url.pathname.slice(1)),
    DB_PASSWORD: decodeURIComponent(url.password),
    DB_PORT: url.port || "5432",
    DB_USER: decodeURIComponent(url.username),
    USE_POSTGRES: "1",
  };
};

// The specs publish many listings a minute as one user (tests/e2e/playwright.config.ts).
const boardLimitsWouldRefuseTheSpecs = "false";

const djangoEnvironment = () => {
  const { file } = e2eEnvironment();

  return {
    ...process.env,
    ...Object.fromEntries(file),
    ...djangoDatabaseEnvironment(),
    BOARD_LIMITS_ENFORCED: boardLimitsWouldRefuseTheSpecs,
    PATH: `${harnessPaths.venvBin}${path.delimiter}${process.env.PATH ?? ""}`,
  };
};

// NOTE: E2E_ROLLOUT_FORCE (django or rust) forces one backend; E2E_ROLLOUT_RUST_HOSTS (comma
// separated sphere hosts) turns those spheres on through the flag, served by `startFlags`.
const rolloutRustHosts = () =>
  (process.env.E2E_ROLLOUT_RUST_HOSTS ?? "")
    .split(",")
    .map((host) => host.trim())
    .filter((host) => host !== "");

const frontDoorEnvironment = () => ({
  DJANGO_UPSTREAM: `http://127.0.0.1:${DJANGO_UPSTREAM_PORT}`,
  ROLLOUT_FORCE: process.env.E2E_ROLLOUT_FORCE ?? "",
  ROLLOUT_POLL_SECONDS: "1",
  ...(rolloutRustHosts().length > 0
    ? {
        POSTHOG_FEATURE_FLAGS_KEY: "phs_e2e_flags_key",
        POSTHOG_HOST: `http://127.0.0.1:${FLAGS_PORT}`,
      }
    : {}),
});

// A stand-in for PostHog's local_evaluation endpoint: the `rust-backend` flag with one release
// condition naming the hosts. Nothing here reaches PostHog.
const startFlags = async (hosts: readonly string[]) => {
  const definitions = JSON.stringify({
    flags: [
      {
        active: true,
        filters: {
          groups: [
            {
              properties: [{ key: "sphere_host", operator: "exact", type: "person", value: hosts }],
              rollout_percentage: 100,
            },
          ],
        },
        key: "rust-backend",
      },
    ],
  });

  const server = createServer((request, response) => {
    const polled = request.url?.startsWith("/api/feature_flag/local_evaluation/") === true;

    response.writeHead(200, { "content-type": "application/json" });
    response.end(polled ? definitions : "{}");
  });

  server.listen(FLAGS_PORT, "127.0.0.1");
  await once(server, "listening");

  return server;
};

const panelAndWizardWritesNeedReadWrite = "mode=rw";

const djangoFilemailCaptureTheSpecsRead = path.join(harnessPaths.e2e, ".e2e-mail");

const wizardStateOutgrowsCookieSessions = "file";

const databaseEnvironment = () => {
  const postgres = postgresSeed();

  return postgres === undefined
    ? {
        DATABASE_URL: `sqlite://${harnessPaths.database}?${panelAndWizardWritesNeedReadWrite}`,
        DB_CONNECTION: "sqlite",
      }
    : { DATABASE_URL: postgres, DB_CONNECTION: "pgsql" };
};

interface RustOrigin {
  readonly appUrl: string;
  readonly port: number;
  readonly posthogHost?: string;
  readonly rootDomain?: string;
  readonly sessionCookieDomain?: string;
}

const rustEnvironment = (origin: RustOrigin = { appUrl: BASE_URL, port: PORT }) => {
  const { file, secretKey } = e2eEnvironment();

  return {
    ...process.env,
    ALLOWED_HOSTS: file.get("ALLOWED_HOSTS"),
    APP_DEBUG: "false",
    APP_ENV: "production",
    APP_KEY: `base64:${randomBytes(32).toString("base64")}`,
    APP_URL: origin.appUrl,
    BOARD_LIMITS_ENFORCED: boardLimitsWouldRefuseTheSpecs,
    CREDENTIALS_ENCRYPTION_KEY: file.get("CREDENTIALS_ENCRYPTION_KEY") ?? "",
    ...databaseEnvironment(),
    DJANGO_SECRET_KEY: secretKey,
    ENABLE_CSP: file.get("ENABLE_CSP"),
    ENV: file.get("ENV"),
    INERTIA_SSR: "true",
    LOG_LEVEL: "warn",
    MAIL_FILE_DIR: djangoFilemailCaptureTheSpecsRead,
    MAIL_MAILER: "file",
    PARLEY_AGENT_HOST: file.get("PARLEY_AGENT_HOST"),
    POSTHOG_API_KEY: file.get("POSTHOG_API_KEY"),
    POSTHOG_HOST: origin.posthogHost ?? file.get("POSTHOG_HOST"),
    ROOT_DOMAIN: origin.rootDomain ?? file.get("ROOT_DOMAIN") ?? "",
    SERVER_PORT: String(origin.port),
    SESSION_COOKIE_DOMAIN: origin.sessionCookieDomain ?? file.get("SESSION_COOKIE_DOMAIN") ?? "",
    SESSION_DRIVER: wizardStateOutgrowsCookieSessions,
    STAFF_MAIL_WEBHOOK_SECRET: file.get("STAFF_MAIL_WEBHOOK_SECRET") ?? "",
    STRIPE_CONNECT_WEBHOOK_SECRET: file.get("STRIPE_CONNECT_WEBHOOK_SECRET") ?? "",
    STRIPE_SECRET_KEY: file.get("STRIPE_SECRET_KEY") ?? "",
    WORKOS_API_KEY: file.get("WORKOS_API_KEY") ?? "",
    WORKOS_BASE_URL: file.get("WORKOS_BASE_URL") ?? "",
    WORKOS_CLIENT_ID: file.get("WORKOS_CLIENT_ID") ?? "",
  };
};

export const PRIVACY_PORT = 8001;

// NOTE: mise.toml's test:e2e:serve:privacy gives Django's copy the same overrides:
// a registrable parent domain the shared-parent cookie tests need, and PostHog's EU host.
export const rustPrivacyEnvironment = () =>
  rustEnvironment({
    // NOTE: localhost, not ludamus.localhost: TrustHosts trusts APP_URL's host and its
    // subdomains, and the spec checks health at localhost:8001.
    appUrl: `http://localhost:${PRIVACY_PORT}`,
    port: PRIVACY_PORT,
    posthogHost: "https://eu.i.posthog.com",
    rootDomain: `ludamus.localhost:${PRIVACY_PORT}`,
    sessionCookieDomain: ".ludamus.localhost",
  });

// The Rust server owns its schema (laravel-rust/RELEASE.md, Data and schema ownership): on
// Django's seed its migrations record the baseline and add the server's own tables.
const migrateRust = (logFile: string) => {
  const migrated = spawnSync(harnessPaths.rustBinary, ["migrate", "--force"], {
    cwd: harnessPaths.rust,
    encoding: "utf8",
    env: rustEnvironment(),
  });

  if (migrated.status !== 0) {
    throw new HarnessError(
      `The Rust server's migrations failed (exit ${migrated.status ?? migrated.signal}): ${migrated.stderr || migrated.stdout} (server log: ${logFile})`,
    );
  }
};

const djangoCommand = (address: string) => ({
  args: ["runserver", "--insecure", "--noreload", address],
  command: path.join(harnessPaths.venvBin, "django-admin"),
  cwd: harnessPaths.repo,
  env: djangoEnvironment(),
});

const commandFor = (target: Target) => {
  if (target === "baseline") {
    return djangoCommand(`localhost:${PORT}`);
  }

  return {
    args: [],
    command: harnessPaths.rustBinary,
    cwd: harnessPaths.rust,
    env:
      target === "front-door"
        ? { ...rustEnvironment(), ...frontDoorEnvironment() }
        : rustEnvironment(),
  };
};

export interface Server {
  readonly child: ChildProcess | undefined;
  // Django behind the front door, and the stand-in for PostHog's flag definitions.
  readonly django?: ChildProcess;
  readonly flags?: ReturnType<typeof createServer>;
  readonly logFile: string;
  readonly ssrSidecar: ChildProcess | undefined;
  readonly target: Target;
  // The stand-in for WorkOS that .env.e2e's WORKOS_BASE_URL names, which login.spec.ts signs in
  // through; mise.toml's test:e2e:serve starts the same one for Django.
  readonly workos?: ChildProcess;
}

const hasExited = (child: ChildProcess) => child.exitCode !== null || child.signalCode !== null;

const STOP_GRACE_MS = 5000;

const stopProcess = async (child: ChildProcess | undefined) => {
  if (child === undefined || hasExited(child)) {
    return;
  }

  const exit = once(child, "exit");

  child.kill("SIGTERM");

  const stopped = await Promise.race([exit.then(() => true), delay(STOP_GRACE_MS, false)]);

  if (!stopped) {
    child.kill("SIGKILL");
    await exit;
  }
};

export const stopServer = async ({ child, django, flags, ssrSidecar, workos }: Server) => {
  await stopProcess(child);
  await stopProcess(ssrSidecar);
  await stopProcess(django);
  await stopProcess(workos);
  flags?.close();
};

const READY_TIMEOUT_MS = 120_000;

const POLL_MS = 500;

const waitUntilHealthy = async (server: Server, deadline: number): Promise<void> => {
  const { child, logFile, target } = server;

  if (child !== undefined && child.exitCode !== null) {
    throw new HarnessError(
      `The ${target} server exited with code ${child.exitCode} before it answered on :${PORT}. See ${logFile}.`,
    );
  }

  if ((await statusOf(`${BASE_URL}/healthz/`)) === 200) {
    return;
  }

  if (Date.now() > deadline) {
    await stopServer(server);

    throw new HarnessError(
      `The ${target} server did not answer ${BASE_URL}/healthz/ within ${READY_TIMEOUT_MS / 1000}s. See ${logFile}.`,
    );
  }

  await delay(POLL_MS);
  await waitUntilHealthy(server, deadline);
};

// The front door's own health check is the Rust server's; Django behind it is asked directly.
const waitUntilDjangoAnswers = async (server: Server, deadline: number): Promise<void> => {
  if ((await statusOf(`http://localhost:${DJANGO_UPSTREAM_PORT}/healthz/`)) === 200) {
    return;
  }

  if (Date.now() > deadline || (server.django !== undefined && hasExited(server.django))) {
    await stopServer(server);

    throw new HarnessError(
      `Django did not answer on :${DJANGO_UPSTREAM_PORT} behind the front door. See ${server.logFile}.`,
    );
  }

  await delay(POLL_MS);
  await waitUntilDjangoAnswers(server, deadline);
};

export const startServer = async (target: Target, logDirectory: string): Promise<Server> => {
  if (target !== "baseline") {
    requireRustBuild();
  }

  if (target !== "rust") {
    requireDjangoBuild();
  }

  mkdirSync(logDirectory, { recursive: true });

  const logFile = path.join(logDirectory, `${target}-server.log`);

  if (target !== "baseline") {
    migrateRust(logFile);
  }

  const log = createWriteStream(logFile);
  const { args, command, cwd, env } = commandFor(target);
  const hosts = target === "front-door" ? rolloutRustHosts() : [];
  const flags = hosts.length > 0 ? await startFlags(hosts) : undefined;

  const upstream = djangoCommand(`127.0.0.1:${DJANGO_UPSTREAM_PORT}`);

  const django =
    target === "front-door"
      ? spawn(upstream.command, upstream.args, {
          cwd: upstream.cwd,
          env: upstream.env,
          stdio: ["ignore", "pipe", "pipe"],
        })
      : undefined;

  django?.stdout.pipe(log);
  django?.stderr.pipe(log);

  const ssrSidecar =
    target !== "baseline"
      ? spawn(process.execPath, [harnessPaths.rustSsr], {
          cwd: harnessPaths.rust,
          env: { ...process.env, NODE_ENV: "production" },
          stdio: ["ignore", "pipe", "pipe"],
        })
      : undefined;

  ssrSidecar?.stdout.pipe(log);
  ssrSidecar?.stderr.pipe(log);

  // NOTE: stateless, so one another checkout already runs on the port serves this run too.
  const workos = spawn(path.join(harnessPaths.venvBin, "python"), ["scripts/workos_simulator.py"], {
    cwd: harnessPaths.repo,
    env: { ...process.env, WORKOS_BASE_URL: e2eEnvironment().file.get("WORKOS_BASE_URL") ?? "" },
    stdio: ["ignore", "pipe", "pipe"],
  });

  workos.stdout.pipe(log);
  workos.stderr.pipe(log);

  const child = spawn(command, args, {
    cwd,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });

  child.stdout.pipe(log);
  child.stderr.pipe(log);

  const server = { child, django, flags, logFile, ssrSidecar, target, workos };

  await waitUntilHealthy(server, Date.now() + READY_TIMEOUT_MS);

  if (target === "front-door") {
    await waitUntilDjangoAnswers(server, Date.now() + READY_TIMEOUT_MS);
  }

  return server;
};

export const acquireServer = async (target: Target, logDirectory: string): Promise<Server> => {
  const occupant = await occupantOf(PORT);
  const wanted = target === "baseline" ? "django" : "rust";

  // NOTE: a server already on :8000 says nothing of what is behind it, so the front door is
  // always started here.
  if (occupant === wanted && target !== "front-door") {
    process.stdout.write(`Reusing ${occupantName[occupant]} already on :${PORT}.\n`);

    return { child: undefined, logFile: "", ssrSidecar: undefined, target };
  }

  if (occupant !== "none") {
    throw new HarnessError(
      `Port ${PORT} is busy with ${occupantName[occupant]}, but this run wants the ${target} server. Stop it first: \`mise run test:e2e:kill\`.`,
    );
  }

  return await startServer(target, logDirectory);
};
