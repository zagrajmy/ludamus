// The container's first process (docker/rust.Dockerfile): the server and its Node SSR sidecar
// in one container, as Coolify runs a single one.
//   node scripts/container.mjs
// The sidecar is restarted when it dies, and the image's health check asks it as well as the
// server, so a sidecar that will not stay up turns the container unhealthy. The server is not
// restarted here: when it exits, so does the container, with its exit code, and the platform's
// restart policy decides. SIGTERM goes to the server, which finishes the requests in flight
// (SERVER_SHUTDOWN_TIMEOUT); the sidecar stops after it, since those requests still render.
// Migrations are a command of their own (`zagrajmy-rust migrate --force`); RUN_MIGRATIONS=1
// runs them here first, for a platform with no step before the container starts.
import { spawn, spawnSync } from "node:child_process";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";

const SERVER = "zagrajmy-rust";

const SIDECAR = "bootstrap/ssr/app.js";

const SIDECAR_RESTART_MS = 1000;

const SIGNAL_EXIT_BASE = 128;

const SIGNAL_NUMBERS = { SIGINT: 2, SIGKILL: 9, SIGTERM: 15 };

const say = (event, fields = {}) => {
  process.stdout.write(
    `${JSON.stringify({ event, level: "info", logger: "container", ...fields })}\n`,
  );
};

const state = { sidecar: undefined, stopping: false };

const runSidecar = async () => {
  while (!state.stopping) {
    const child = spawn(process.execPath, [SIDECAR], {
      env: { ...process.env, NODE_ENV: "production" },
      stdio: "inherit",
    });

    state.sidecar = child;

    const [code, signal] = await new Promise((resolve) => {
      child.once("exit", (...exit) => resolve(exit));
      child.once("error", () => resolve([1, null]));
    });

    if (state.stopping) {
      return;
    }

    say("container.sidecar_exited", { code, restart_in_ms: SIDECAR_RESTART_MS, signal });
    await delay(SIDECAR_RESTART_MS);
  }
};

const migrate = () => {
  const migrated = spawnSync(SERVER, ["migrate", "--force"], { stdio: "inherit" });

  if (migrated.status !== 0) {
    say("container.migrations_failed", { code: migrated.status, signal: migrated.signal });
    process.exit(migrated.status ?? 1);
  }
};

if (process.env.RUN_MIGRATIONS === "1") {
  migrate();
}

const sidecarStopped = runSidecar();

const server = spawn(SERVER, ["serve"], { stdio: "inherit" });

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    say("container.stopping", { signal });
    server.kill("SIGTERM");
  });
}

server.once("error", (error) => {
  say("container.server_failed", { error: error.message });
  state.stopping = true;
  state.sidecar?.kill("SIGTERM");
  process.exitCode = 1;
});

server.once("exit", async (code, signal) => {
  state.stopping = true;
  state.sidecar?.kill("SIGTERM");
  await sidecarStopped;
  say("container.server_exited", { code, signal });
  process.exit(code ?? SIGNAL_EXIT_BASE + (SIGNAL_NUMBERS[signal] ?? 0));
});
