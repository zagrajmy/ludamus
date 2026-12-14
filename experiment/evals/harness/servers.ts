import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createWriteStream, existsSync, mkdirSync } from "node:fs";
import { connect } from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { Data } from "effect";

import { readEnvFile } from "./env-file.ts";
import { harnessPaths } from "./paths.ts";

export const PORT = 8000;

export const BASE_URL = `http://localhost:${PORT}`;

export type Target = "baseline" | "new" | "rust";

export type Occupant = "django" | "new" | "none" | "rust" | "unknown";

export class HarnessError extends Data.TaggedError("HarnessError")<{
  readonly message: string;
}> {}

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

  if ((await statusOf(`${origin}/openapi.json`)) === 200) {
    return "new";
  }

  if ((await statusOf(`${origin}${laravelRustHealthPath}`)) === 200) {
    return "rust";
  }

  return (await statusOf(`${origin}/healthz/`)) === 200 ? "django" : "unknown";
};

const occupantName = {
  django: "the Django server",
  new: "the new server",
  none: "nothing",
  rust: "the Laravel Rust server",
  unknown: "an unknown process",
} as const;

// NOTE: with E2E_DATABASE_URL (postgres://...) the Rust server reads the seed Django's prep
// made on Postgres (`USE_POSTGRES=1 mise run test:e2e:prep`) instead of dev.e2e.sqlite3.
const postgresSeed = () => process.env.E2E_DATABASE_URL || undefined;

export const requireSeed = () => {
  const missing = [
    ...(postgresSeed() === undefined ? [harnessPaths.database] : []),
    path.join(harnessPaths.e2e, ".auth-state.json"),
  ].filter((file) => !existsSync(file));

  if (missing.length > 0) {
    throw new HarnessError({
      message: `The e2e seed is missing (${missing.join(", ")}). Run \`mise run test:e2e:prep\` from the repo root first.`,
    });
  }
};

export const requireBuild = () => {
  const missing = [harnessPaths.serverEntry, harnessPaths.webManifest].filter(
    (file) => !existsSync(file)
  );

  if (missing.length > 0) {
    throw new HarnessError({
      message: `The experiment build is missing (${missing.join(", ")}). Run \`mise run experiment:build\` first.`,
    });
  }
};

export const requireDjangoBuild = () => {
  if (!existsSync(path.join(harnessPaths.venvBin, "django-admin"))) {
    throw new HarnessError({
      message: `${harnessPaths.venvBin}/django-admin is missing. Run \`poetry install\` from the repo root.`,
    });
  }

  if (!existsSync(harnessPaths.djangoViteManifest)) {
    throw new HarnessError({
      message: `Django's client build is missing (${harnessPaths.djangoViteManifest}): every page would answer 500. Run \`aubr -C src/ludamus/client build\` from the repo root.`,
    });
  }

  if (!existsSync(harnessPaths.djangoVendoredHtmx)) {
    throw new HarnessError({
      message: `${harnessPaths.djangoVendoredHtmx} is missing: Django's pages would load without htmx. It is git-ignored, so copy it from a checkout that has it.`,
    });
  }
};

export const requireRustBuild = () => {
  const missing = [
    harnessPaths.rustBinary,
    harnessPaths.rustManifest,
    harnessPaths.rustSsr,
  ].filter((file) => !existsSync(file));

  if (missing.length > 0) {
    throw new HarnessError({
      message: `The Laravel Rust build is missing (${missing.join(", ")}). In laravel-rust/, run \`npm run build:ssr\` and \`cargo build --release\`.`,
    });
  }
};

const e2eEnvironment = () => {
  const file = readEnvFile(harnessPaths.e2eEnv);
  const secretKey = file.get("SECRET_KEY");

  if (secretKey === undefined) {
    throw new HarnessError({
      message: `${harnessPaths.e2eEnv} has no SECRET_KEY.`,
    });
  }

  return { file, secretKey };
};

export const newServerEnvironment = () => {
  const { file, secretKey } = e2eEnvironment();

  return {
    ...process.env,
    DATABASE_PATH: harnessPaths.database,
    EMAIL_URL: file.get("EMAIL_URL"),
    MEDIA_ROOT: file.get("MEDIA_ROOT") ?? harnessPaths.media,
    PORT: String(PORT),
    PUBLIC_ORIGIN: BASE_URL,
    ROOT_DOMAIN: file.get("ROOT_DOMAIN") ?? `localhost:${PORT}`,
    SECRET_KEY: secretKey,
  };
};

const djangoEnvironment = () => {
  const { file } = e2eEnvironment();

  return {
    ...process.env,
    ...Object.fromEntries(file),
    PATH: `${harnessPaths.venvBin}${path.delimiter}${process.env.PATH ?? ""}`,
  };
};

const panelAndWizardWritesNeedReadWrite = "mode=rw";

const djangoFilemailCaptureTheSpecsRead = path.join(
  harnessPaths.e2e,
  ".e2e-mail"
);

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

const rustEnvironment = (
  origin: RustOrigin = { appUrl: BASE_URL, port: PORT }
) => {
  const { file, secretKey } = e2eEnvironment();

  return {
    ...process.env,
    ALLOWED_HOSTS: file.get("ALLOWED_HOSTS"),
    APP_DEBUG: "false",
    APP_ENV: "production",
    APP_KEY: `base64:${randomBytes(32).toString("base64")}`,
    APP_URL: origin.appUrl,
    AUTH0_CLIENT_ID: file.get("AUTH0_CLIENT_ID") ?? "",
    AUTH0_CLIENT_SECRET: file.get("AUTH0_CLIENT_SECRET") ?? "",
    AUTH0_DOMAIN: file.get("AUTH0_DOMAIN") ?? "",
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
    SESSION_COOKIE_DOMAIN:
      origin.sessionCookieDomain ?? file.get("SESSION_COOKIE_DOMAIN") ?? "",
    SESSION_DRIVER: wizardStateOutgrowsCookieSessions,
    STAFF_MAIL_WEBHOOK_SECRET: file.get("STAFF_MAIL_WEBHOOK_SECRET") ?? "",
    STRIPE_CONNECT_WEBHOOK_SECRET: file.get("STRIPE_CONNECT_WEBHOOK_SECRET") ?? "",
    STRIPE_SECRET_KEY: file.get("STRIPE_SECRET_KEY") ?? "",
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
    throw new HarnessError({
      message: `The Rust server's migrations failed (exit ${migrated.status ?? migrated.signal}): ${migrated.stderr || migrated.stdout} (server log: ${logFile})`,
    });
  }
};

const commandFor = (target: Target) => {
  if (target === "new") {
    return {
      args: ["--conditions=production", harnessPaths.serverEntry],
      command: process.execPath,
      cwd: harnessPaths.repo,
      env: newServerEnvironment(),
    };
  }

  if (target === "rust") {
    return {
      args: [],
      command: harnessPaths.rustBinary,
      cwd: harnessPaths.rust,
      env: rustEnvironment(),
    };
  }

  return {
    args: ["runserver", "--insecure", "--noreload", `localhost:${PORT}`],
    command: path.join(harnessPaths.venvBin, "django-admin"),
    cwd: harnessPaths.repo,
    env: djangoEnvironment(),
  };
};

export interface Server {
  readonly child: ChildProcess | undefined;
  readonly logFile: string;
  readonly ssrSidecar: ChildProcess | undefined;
  readonly target: Target;
}

const hasExited = (child: ChildProcess) =>
  child.exitCode !== null || child.signalCode !== null;

const STOP_GRACE_MS = 5000;

const stopProcess = async (child: ChildProcess | undefined) => {
  if (child === undefined || hasExited(child)) {
    return;
  }

  const exit = once(child, "exit");

  child.kill("SIGTERM");

  const stopped = await Promise.race([
    exit.then(() => true),
    delay(STOP_GRACE_MS, false),
  ]);

  if (!stopped) {
    child.kill("SIGKILL");
    await exit;
  }
};

export const stopServer = async ({ child, ssrSidecar }: Server) => {
  await stopProcess(child);
  await stopProcess(ssrSidecar);
};

const READY_TIMEOUT_MS = 120_000;

const POLL_MS = 500;

const waitUntilHealthy = async (
  server: Server,
  deadline: number
): Promise<void> => {
  const { child, logFile, target } = server;

  if (child !== undefined && child.exitCode !== null) {
    throw new HarnessError({
      message: `The ${target} server exited with code ${child.exitCode} before it answered on :${PORT}. See ${logFile}.`,
    });
  }

  if ((await statusOf(`${BASE_URL}/healthz/`)) === 200) {
    return;
  }

  if (Date.now() > deadline) {
    await stopServer(server);

    throw new HarnessError({
      message: `The ${target} server did not answer ${BASE_URL}/healthz/ within ${READY_TIMEOUT_MS / 1000}s. See ${logFile}.`,
    });
  }

  await delay(POLL_MS);
  await waitUntilHealthy(server, deadline);
};

export const startServer = async (
  target: Target,
  logDirectory: string
): Promise<Server> => {
  if (target === "new") {
    requireBuild();
  } else if (target === "rust") {
    requireRustBuild();
  } else {
    requireDjangoBuild();
  }

  mkdirSync(logDirectory, { recursive: true });

  const logFile = path.join(logDirectory, `${target}-server.log`);

  if (target === "rust") {
    migrateRust(logFile);
  }

  const log = createWriteStream(logFile);
  const { args, command, cwd, env } = commandFor(target);

  const ssrSidecar =
    target === "rust"
      ? spawn(process.execPath, [harnessPaths.rustSsr], {
          cwd: harnessPaths.rust,
          env: { ...process.env, NODE_ENV: "production" },
          stdio: ["ignore", "pipe", "pipe"],
        })
      : undefined;

  ssrSidecar?.stdout.pipe(log);
  ssrSidecar?.stderr.pipe(log);

  const child = spawn(command, args, {
    cwd,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });

  child.stdout.pipe(log);
  child.stderr.pipe(log);

  const server = { child, logFile, ssrSidecar, target };

  await waitUntilHealthy(server, Date.now() + READY_TIMEOUT_MS);

  return server;
};

export const acquireServer = async (
  target: Target,
  logDirectory: string
): Promise<Server> => {
  const occupant = await occupantOf(PORT);
  const wanted = target === "baseline" ? "django" : target;

  if (occupant === wanted) {
    process.stdout.write(
      `Reusing ${occupantName[occupant]} already on :${PORT}.\n`
    );

    return { child: undefined, logFile: "", ssrSidecar: undefined, target };
  }

  if (occupant !== "none") {
    throw new HarnessError({
      message: `Port ${PORT} is busy with ${occupantName[occupant]}, but this run wants the ${target} server. Stop it first: \`mise run test:e2e:kill\`.`,
    });
  }

  return await startServer(target, logDirectory);
};
