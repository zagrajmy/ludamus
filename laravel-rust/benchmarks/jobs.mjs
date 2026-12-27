// node benchmarks/jobs.mjs [--bin target/release/zagrajmy-rust] [--backlog 50000] [--count 500]
// Time the live worker on a fresh SQLite backlog, including server startup. A deleted announcement
// makes fanout a small idempotent job. Every job goes through claim, transaction and settlement.
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as wait } from "node:timers/promises";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    bin: { type: "string", default: "target/release/zagrajmy-rust" },
    backlog: { type: "string", default: "50000" },
    count: { type: "string", default: "500" },
  },
});
const bin = path.resolve(values.bin);
const backlog = Number(values.backlog);
const count = Number(values.count);
if (
  !Number.isSafeInteger(backlog) ||
  !Number.isSafeInteger(count) ||
  count < 1 ||
  count > backlog
) {
  throw new Error("Expected positive integers with count <= backlog");
}

const cwd = mkdtempSync(path.join(tmpdir(), "zagrajmy-jobs-"));
const database = path.join(cwd, "queue.sqlite3");
const env = {
  ENV: "test",
  SECRET_KEY: "benchmark-only",
  SERVER_HOST: "127.0.0.1",
  SERVER_PORT: "0",
  SERVER_SHUTDOWN_TIMEOUT: "0",
  DB_CONNECTION: "sqlite",
  DATABASE_URL: `sqlite://${database}?mode=rwc&journal_mode=wal`,
  LOG_LEVEL: "error",
  INERTIA_SSR: "false",
  SCHEDULER_MODE: "cron",
};
try {
  mkdirSync(path.join(cwd, "storage/framework/sessions"), { recursive: true });
  symlinkSync(path.resolve(import.meta.dirname, "../resources"), path.join(cwd, "resources"));
  execFileSync(bin, ["migrate", "--force"], { cwd, env });
  const db = new DatabaseSync(database);
  try {
    const insert =
      db.prepare(`INSERT INTO rust_job (kind, payload, state, attempts, run_at, created_at)
      VALUES ('announcement_fanout', ?, 'pending', 0, '2020-01-01 00:00:00.000000', '2020-01-01 00:00:00.000000')`);
    db.exec("BEGIN");
    for (let id = 1; id <= backlog; id++) {
      insert.run(JSON.stringify({ kind: "announcement_fanout", announcement_id: id }));
    }
    db.exec("COMMIT");
    const left = db.prepare("SELECT id FROM rust_job WHERE id <= ? LIMIT 1");
    const start = performance.now();
    const server = spawn(bin, [], { cwd, env, stdio: ["ignore", "ignore", "inherit"] });
    try {
      while (left.get(count)) {
        if (server.exitCode !== null || performance.now() - start > 120_000) {
          throw new Error("The server did not finish the requested jobs");
        }
        await wait(1);
      }
      console.log({ backlog, count, elapsedMs: performance.now() - start });
    } finally {
      if (server.kill()) await once(server, "exit");
    }
  } finally {
    db.close();
  }
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
