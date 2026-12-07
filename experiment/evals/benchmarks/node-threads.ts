import { availableParallelism } from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";

const server = path.resolve(
  import.meta.dirname,
  "../../apps/server/dist/main.js"
);

for (const _ of Array.from({ length: availableParallelism() })) {
  const worker = new Worker(server, {
    env: { ...process.env, SHARE_PORT: "true" },
  });

  worker.once("exit", (code) => {
    process.exit(code === 0 ? 1 : code);
  });
}

process.on("SIGTERM", () => {
  process.exit(0);
});
