// usage: node summarize.mjs file.jsonl [--conns 8] [--label before] [--md]
// Per route and server: median rps over rounds with min-max, median p50/p95/p99, peak RSS.
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    conns: { type: "string" },
    label: { type: "string" },
    md: { type: "boolean", default: false },
  },
});
const rows = positionals.flatMap((f) =>
  readFileSync(f, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l)),
);
const median = (xs) => {
  const s = xs.filter((x) => x !== null).toSorted((a, b) => a - b);
  if (!s.length) return null;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const key = (r) => `${r.label}|${r.server}-${r.database}`;
const groups = new Map();
for (const r of rows) {
  if (r.kind !== "load") continue;
  if (o.label && r.label !== o.label) continue;
  if (o.conns && String(r.connections) !== o.conns) continue;
  const k = `${r.route}|${r.connections}|${key(r)}`;
  if (!groups.has(k)) groups.set(k, []);
  groups.get(k).push(r);
}
const f = (x, d = 1) => (x === null || x === undefined ? "-" : Number(x).toFixed(d));
const out = [];
for (const [k, rs] of [...groups].sort()) {
  const [route, conns, target] = k
    .split("|")
    .reduce(
      (a, v, i) => (i < 2 ? [...a, v] : [a[0], a[1], `${a[2] ?? ""}${a[2] ? "|" : ""}${v}`]),
      [],
    );
  const rps = rs.map((r) => r.rps);
  const bad = rs.reduce((s, r) => s + r.unexpected, 0);
  out.push({
    route,
    conns,
    target,
    n: rs.length,
    rps: median(rps),
    min: Math.min(...rps),
    max: Math.max(...rps),
    p50: median(rs.map((r) => r.p50)),
    p95: median(rs.map((r) => r.p95)),
    p99: median(rs.map((r) => r.p99)),
    cpu: median(rs.map((r) => r.cpu_ms_per_request)),
    rss: Math.max(...rs.map((r) => r.rss)) / 2 ** 20,
    bad,
    load: Math.max(...rs.map((r) => r.load1)),
  });
}
for (const r of out) {
  console.log(
    `${r.route.padEnd(26)} c${r.conns.padEnd(3)} ${r.target.padEnd(24)} n${r.n} ${f(r.rps, 0).padStart(6)} (${f(r.min, 0)}-${f(r.max, 0)}) rps  p50 ${f(r.p50)} p95 ${f(r.p95)} p99 ${f(r.p99)} ms  cpu ${f(r.cpu, 2)} ms/req  rss ${f(r.rss, 0)} MB  load<=${f(r.load, 2)}${r.bad ? `  UNEXPECTED ${r.bad}` : ""}`,
  );
}
for (const r of rows.filter((r) => r.kind === "boot" && (!o.label || r.label === o.label))) {
  console.log(
    `boot ${r.label} ${r.server}-${r.database} r${r.round}: cold ${r.cold_start_ms} ms, sidecar ${r.sidecar_start_ms ?? "-"} ms, first dense page ${r.first_dense_page_ms} ms (${r.first_dense_status}), idle rss ${f(r.idle_rss / 2 ** 20, 0)} MB, load ${r.load1}`,
  );
}
