import { spawn } from "node:child_process";

import { harnessPaths } from "./paths.ts";
import { requireRustBuild, rustPrivacyEnvironment } from "./servers.ts";

// The Laravel Rust server a second time, on :8001 under ludamus.localhost, over the same
// database. It renders through the SSR sidecar the main run already started.
requireRustBuild();

const child = spawn(harnessPaths.rustBinary, [], {
  cwd: harnessPaths.rust,
  env: rustPrivacyEnvironment(),
  stdio: "inherit",
});

const forward = (signal: NodeJS.Signals) => {
  child.kill(signal);
};

process.on("SIGTERM", forward);
process.on("SIGINT", forward);

child.on("exit", (code, signal) => {
  process.exitCode = code ?? (signal === null ? 1 : 0);
});
