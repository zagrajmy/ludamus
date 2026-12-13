import { spawn } from "node:child_process";
import { once } from "node:events";
import path from "node:path";

import { test } from "./fixtures";

// NOTE: not "/": that redirects to ludamus.localhost, which Node resolves only
// where the system resolver does.
const HEALTH_URL = "http://localhost:8001/healthz/";
const START_TIMEOUT_MS = 180_000;
const STOP_TIMEOUT_MS = 5000;
const repoRoot = path.resolve(__dirname, "../../../..");

const answers = async () => {
  try {
    return (await fetch(HEALTH_URL, { signal: AbortSignal.timeout(2000) })).ok;
  } catch {
    return false;
  }
};

const pause = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const untilAnswers = async (exited: () => number | null) => {
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (await answers()) return;
    const code = exited();
    if (code !== null) throw new Error(`the privacy server exited with ${code} before answering`);
    await pause(500);
  }
  throw new Error(`the privacy server did not answer ${HEALTH_URL} in ${START_TIMEOUT_MS} ms`);
};

// The app again on :8001 with a registrable parent domain (ludamus.localhost),
// which the shared-parent cookie tests need and the main server's .localhost
// cannot give. Only the spec files that call this pay for it; they run serially
// so one worker owns the port.
export const servePrivacyOrigin = () => {
  let stop = async () => {};

  test.describe.configure({ mode: "serial" });

  test.beforeAll(async () => {
    test.setTimeout(START_TIMEOUT_MS);
    if (await answers()) return;
    const server = spawn(
      process.env.E2E_PRIVACY_SERVER_COMMAND ?? "mise run test:e2e:serve:privacy",
      { cwd: repoRoot, detached: true, shell: true, stdio: "ignore" },
    );
    const exit = once(server, "exit");
    stop = async () => {
      if (server.exitCode !== null || server.pid === undefined) return;
      process.kill(-server.pid, "SIGTERM");
      const stopped = await Promise.race([
        exit.then(() => true),
        pause(STOP_TIMEOUT_MS).then(() => false),
      ]);
      if (!stopped) process.kill(-server.pid, "SIGKILL");
    };
    await untilAnswers(() => server.exitCode);
  });

  test.afterAll(async () => {
    await stop();
  });
};
