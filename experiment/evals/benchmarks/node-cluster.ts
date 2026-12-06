import cluster from "node:cluster";
import { availableParallelism } from "node:os";
import path from "node:path";

cluster.setupPrimary({
  exec: path.resolve(import.meta.dirname, "../../apps/server/dist/main.js"),
});

for (const _ of Array.from({ length: availableParallelism() })) {
  cluster.fork();
}

process.on("SIGTERM", () => {
  process.exit(0);
});
