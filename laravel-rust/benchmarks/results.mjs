// usage: node results.mjs results.json file.jsonl...  -> one file: units, machine, rows
import { readFileSync, writeFileSync } from "node:fs";
import { cpus, totalmem } from "node:os";

const [out, ...files] = process.argv.slice(2);
const lines = files.flatMap((f) =>
  readFileSync(f, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l)),
);
const loads = lines.filter((r) => r.kind === "load");
// One row per line keeps the file small enough to commit and still diffable.
const results = loads.map((r) => ({
  label: r.label,
  commit: r.commit,
  route: r.route,
  server: r.server,
  database: r.database,
  connections: r.connections,
  round: r.round,
  rps: r.rps,
  p50: r.p50,
  p95: r.p95,
  p99: r.p99,
  rss: r.rss,
  unexpected: r.unexpected,
  cpu_ms_per_request: r.cpu_ms_per_request,
  load1: r.load1,
}));
const routes = Object.fromEntries(loads.map((r) => [r.route, `${r.method} ${r.path}`]));
const boots = lines.filter((r) => r.kind === "boot").map(({ kind: _kind, ...rest }) => rest);
const wide = lines.filter((r) => r.kind === "wide").map(({ kind: _kind, ...rest }) => rest);
const block = (rows) => `[\n${rows.map((row) => `  ${JSON.stringify(row)}`).join(",\n")}\n ]`;
const head = {
  units: {
    rps: "requests per second",
    p50: "ms",
    p95: "ms",
    p99: "ms",
    rss: "bytes, peak over the measurement, server process tree",
    cpu_ms_per_request: "ms of server process tree CPU, PostgreSQL not included",
    load1: "one-minute load average right after the measurement",
  },
  machine: { cores: cpus().length, model: cpus()[0]?.model, memory_bytes: totalmem() },
  routes,
};
writeFileSync(
  out,
  `${JSON.stringify(head, null, 1).slice(0, -2)},\n "results": ${block(results)},\n "boots": ${block(boots)},\n "wide_events": ${block(wide)}\n}\n`,
);
console.log(`${results.length} rows, ${boots.length} boots, ${wide.length} wide-event summaries`);
