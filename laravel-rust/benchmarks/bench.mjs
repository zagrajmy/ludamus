// One benchmark unit: start one server on a fresh copy of the seed, measure every route at every
// connection count, stop it, append one JSON line per measurement to --out. BENCHMARKS.md has
// the method; run.sh seeds and drives the rounds.
// usage: node bench.mjs --server rust-sqlite|rust-pg|django-pg|front-door-pg --round N --label before
//        --out file.jsonl [--conns 1,8,64] [--duration 5000] [--routes a,b] [--bin path]
//        [--env NAME=value ...] [--commit sha]
// --commit names the commit --bin was built from (default: the checkout's HEAD).
// front-door-pg is the rollout's "every sphere on Django" stage: gunicorn, and the Rust server in
// front of it with ROLLOUT_FORCE=django. Each of its routes is measured twice in turn, straight
// at gunicorn ("django-direct") and through the front door ("django-via-rust").
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  appendFileSync,
  copyFileSync,
  readFileSync,
  readdirSync,
  rmSync,
  mkdirSync,
  statSync,
  openSync,
} from "node:fs";
import { Agent, request } from "node:http";
import { loadavg, tmpdir } from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as wait } from "node:timers/promises";
import { parseArgs } from "node:util";

const { values: o } = parseArgs({
  options: {
    server: { type: "string" },
    round: { type: "string", default: "1" },
    label: { type: "string", default: "before" },
    out: { type: "string" },
    conns: { type: "string", default: "1,8,64" },
    duration: { type: "string", default: "5000" },
    warmup: { type: "string", default: "20" },
    routes: { type: "string" },
    setup: { type: "string" },
    env: { type: "string", multiple: true },
    bin: { type: "string" },
    commit: { type: "string" },
  },
});

const server = o.server;
const ROOT = path.resolve(import.meta.dirname, "../..");
const R = process.env.BENCH_WORK ?? path.join(tmpdir(), "zagrajmy-bench");
const RUST = `${ROOT}/laravel-rust`;
const BIN = o.bin ?? `${RUST}/target/release/zagrajmy-rust`;
const PG = process.env.BENCH_POSTGRES ?? "postgres://postgres:postgres@localhost:5432";
const PORTS = { "rust-sqlite": 8044, "rust-pg": 8045, "django-pg": 8046, "front-door-pg": 8047 };
const UPSTREAM_PORT = 8048;
const frontDoor = server === "front-door-pg";
const port = PORTS[server];
if (port === undefined) throw new Error(`unknown server ${server}`);
const database = server.endsWith("sqlite") ? "sqlite" : "postgres";
const seedDir = database === "sqlite" ? `${R}/seed-sqlite` : `${R}/seed-pg`;
const setup = JSON.parse(readFileSync(o.setup ?? `${R}/setup.json`, "utf8"));
const extraEnv = Object.fromEntries((o.env ?? []).map((pair) => pair.split(/=(.*)/su).slice(0, 2)));

const e2eEnv = Object.fromEntries(
  readFileSync(`${ROOT}/.env.e2e`, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"))
    .map((line) => {
      const at = line.indexOf("=");
      return [line.slice(0, at), line.slice(at + 1).replaceAll(/^['"]|['"]$/gu, "")];
    }),
);

const cookieOf = (state) => {
  const jar = JSON.parse(readFileSync(`${seedDir}/${state}`, "utf8")).cookies;
  return Object.fromEntries(jar.map((c) => [c.name, c.value]));
};
const users = { user: cookieOf(".auth-state.json"), manager: cookieOf(".auth-state-manager.json") };
const cookieHeader = (jar) =>
  Object.entries(jar)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");

// ---- database -------------------------------------------------------------------------------
const runDb = `${R}/run/${server}.sqlite3`;
const pgRunName = "bench44_run";
const retarget = (sql) => sql.replaceAll("PORT", String(port));
const domainSql =
  "UPDATE django_site SET domain = replace(domain, 'localhost:8000', 'localhost:PORT') WHERE domain LIKE '%localhost:8000'";
const prepareDatabase = () => {
  if (database === "sqlite") {
    for (const suffix of ["", "-wal", "-shm"]) rmSync(`${runDb}${suffix}`, { force: true });
    copyFileSync(`${seedDir}/db.sqlite3`, runDb);
    const db = new DatabaseSync(runDb);
    db.exec(retarget(domainSql));
    db.close();
    return;
  }
  execFileSync("psql", [
    "-q",
    `${PG}/postgres`,
    "-c",
    `DROP DATABASE IF EXISTS ${pgRunName} WITH (FORCE)`,
    "-c",
    `CREATE DATABASE ${pgRunName} TEMPLATE bench44_pg_pristine`,
  ]);
  execFileSync("psql", ["-q", `${PG}/${pgRunName}`, "-c", retarget(domainSql)]);
};

// ---- processes ------------------------------------------------------------------------------
const statOf = (pid) => {
  try {
    const s = readFileSync(`/proc/${pid}/stat`, "utf8");
    return s.slice(s.lastIndexOf(")") + 2).split(" ");
  } catch {
    return [];
  }
};
const tree = (roots) => {
  const parents = new Map(
    readdirSync("/proc")
      .map(Number)
      .filter(Number.isInteger)
      .map((pid) => [pid, Number(statOf(pid)[1] ?? 0)]),
  );
  const all = new Set(roots);
  for (let grew = true; grew; ) {
    grew = false;
    for (const [pid, parent] of parents)
      if (all.has(parent) && !all.has(pid)) {
        all.add(pid);
        grew = true;
      }
  }
  return [...all];
};
const rssOf = (pid) => {
  try {
    const line = readFileSync(`/proc/${pid}/status`, "utf8")
      .split("\n")
      .find((l) => l.startsWith("VmRSS:"));
    return line ? Number(line.split(/\s+/u)[1]) * 1024 : 0;
  } catch {
    return 0;
  }
};
const cpuOf = (pid) => {
  const f = statOf(pid);
  return (Number(f[11] ?? 0) + Number(f[12] ?? 0)) / 100;
};
const usage = (roots) => {
  const pids = tree(roots);
  return {
    cpu: pids.reduce((s, p) => s + cpuOf(p), 0),
    rss: pids.reduce((s, p) => s + rssOf(p), 0),
  };
};

const children = [];
mkdirSync(`${R}/run/mail`, { recursive: true });
const logPath = `${R}/run/${server}.log`;
const logFd = openSync(logPath, "w");
const start = (command, args, env, cwd) => {
  const child = spawn(command, args, { cwd, env, stdio: ["ignore", logFd, logFd] });
  children.push(child);
  return child;
};
const stopAll = async () => {
  for (const child of children.toReversed()) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    const exited = new Promise((resolve) => child.once("exit", resolve));
    child.kill("SIGTERM");
    const timer = setTimeout(() => child.kill("SIGKILL"), 8000);
    await exited;
    clearTimeout(timer);
  }
};

const status = (url, headers = {}) =>
  new Promise((resolve) => {
    const u = new URL(url);
    const r = request(
      {
        host: "127.0.0.1",
        port: u.port,
        path: u.pathname + u.search,
        headers: { host: u.host, ...headers },
      },
      (res) => {
        let body = "";
        res.on("data", (c) => {
          body += c;
        });
        res.on("end", () => resolve({ status: res.statusCode, body, headers: res.headers }));
      },
    );
    r.on("error", () => resolve({ status: 0, body: "", headers: {} }));
    r.end();
  });
const until = async (url, ms) => {
  const t0 = performance.now();
  while (performance.now() - t0 < ms) {
    const r = await status(url);
    if (r.status > 0 && r.status < 500) return performance.now();
    await wait(20);
  }
  throw new Error(`${url} did not come up in ${ms} ms`);
};

const origin = `http://localhost:${port}`;
const rustEnv = () => ({
  ...process.env,
  ALLOWED_HOSTS: e2eEnv.ALLOWED_HOSTS,
  APP_DEBUG: "false",
  APP_ENV: "production",
  APP_KEY: `base64:${randomBytes(32).toString("base64")}`,
  APP_URL: origin,
  AUTH0_CLIENT_ID: e2eEnv.AUTH0_CLIENT_ID,
  AUTH0_CLIENT_SECRET: e2eEnv.AUTH0_CLIENT_SECRET,
  AUTH0_DOMAIN: e2eEnv.AUTH0_DOMAIN,
  ...(database === "sqlite"
    ? { DATABASE_URL: `sqlite://${runDb}?mode=rw`, DB_CONNECTION: "sqlite" }
    : { DATABASE_URL: `${PG}/${pgRunName}`, DB_CONNECTION: "pgsql" }),
  DJANGO_SECRET_KEY: e2eEnv.SECRET_KEY,
  ENABLE_CSP: e2eEnv.ENABLE_CSP,
  ENV: e2eEnv.ENV,
  INERTIA_SSR: "true",
  LOG_LEVEL: "info",
  MAIL_FILE_DIR: `${R}/run/mail`,
  MAIL_MAILER: "file",
  PARLEY_AGENT_HOST: e2eEnv.PARLEY_AGENT_HOST,
  POSTHOG_API_KEY: e2eEnv.POSTHOG_API_KEY,
  POSTHOG_HOST: e2eEnv.POSTHOG_HOST,
  ROOT_DOMAIN: `localhost:${port}`,
  SERVER_PORT: String(port),
  SESSION_COOKIE_DOMAIN: e2eEnv.SESSION_COOKIE_DOMAIN,
  SESSION_DRIVER: "file",
  ...(frontDoor
    ? { DJANGO_UPSTREAM: `http://127.0.0.1:${UPSTREAM_PORT}`, ROLLOUT_FORCE: "django" }
    : {}),
  ...extraEnv,
});
const djangoEnv = () => ({
  ...process.env,
  ...e2eEnv,
  DEBUG: "False",
  IN_TESTS: "False",
  POSTHOG_API_KEY: "",
  USE_POSTGRES: "True",
  DB_NAME: pgRunName,
  DB_USER: "postgres",
  DB_PASSWORD: "postgres",
  DB_HOST: "localhost",
  DB_PORT: "5432",
  DJANGO_SETTINGS_MODULE: "django_bench_settings",
  PYTHONPATH: `${ROOT}/src:${RUST}/benchmarks`,
  PATH: `${ROOT}/.venv/bin:${process.env.PATH}`,
  ROOT_DOMAIN: `localhost:${port}`,
  EMAIL_URL: `filemail://${R}/run/mail`,
  ...extraEnv,
});

const gunicorn = (bind) =>
  start(
    "gunicorn",
    [
      "--bind",
      `127.0.0.1:${bind}`,
      "--workers",
      "4",
      "--threads",
      "2",
      "--worker-class",
      "gthread",
      "--worker-tmp-dir",
      "/dev/shm",
      "--keep-alive",
      "190",
      "--timeout",
      "60",
      "--log-level",
      "warning",
      "ludamus.edges.wsgi:application",
    ],
    djangoEnv(),
    ROOT,
  );

const boot = async () => {
  const facts = {};
  if (frontDoor) {
    const django = gunicorn(UPSTREAM_PORT);
    await until(`http://localhost:${UPSTREAM_PORT}/healthz/`, 90000);
    facts.upstreamPids = [django.pid];
  }
  if (server.startsWith("rust") || frontDoor) {
    // A fresh deploy: the container starts with an empty session directory.
    rmSync(`${RUST}/storage/framework/sessions`, { recursive: true, force: true });
    mkdirSync(`${RUST}/storage/framework/sessions`, { recursive: true });
    const migrated = spawnSync(BIN, ["migrate", "--force"], {
      cwd: RUST,
      env: rustEnv(),
      encoding: "utf8",
    });
    if (migrated.status !== 0)
      throw new Error(`migrate failed: ${migrated.stderr}${migrated.stdout}`);
    const s0 = performance.now();
    const sidecar = start(
      "node",
      ["bootstrap/ssr/app.js"],
      {
        ...process.env,
        NODE_ENV: "production",
        ...(process.env.SIDECAR_NODE_OPTIONS
          ? { NODE_OPTIONS: process.env.SIDECAR_NODE_OPTIONS }
          : {}),
      },
      RUST,
    );
    facts.sidecarStartMs = (await until("http://127.0.0.1:13714/health", 30000)) - s0;
    const t0 = performance.now();
    const main = start(BIN, [], rustEnv(), RUST);
    facts.coldStartMs = (await until(`${origin}/healthz/`, 60000)) - t0;
    facts.pids = [main.pid, sidecar.pid, ...(facts.upstreamPids ?? [])];
    facts.frontPid = main.pid;
    const about = await status(`${origin}/about/`);
    if (
      !frontDoor &&
      extraEnv.INERTIA_SSR !== "false" &&
      !about.body.includes('data-server-rendered="true"')
    )
      throw new Error("SSR is off: /about/ was not server-rendered");
  } else {
    const t0 = performance.now();
    const main = gunicorn(port);
    facts.coldStartMs = (await until(`${origin}/healthz/`, 90000)) - t0;
    facts.pids = [main.pid];
  }
  const f0 = performance.now();
  const first = await status(`${origin}${setup.densePath}`);
  facts.firstDensePageMs = performance.now() - f0;
  facts.firstDenseStatus = first.status;
  return facts;
};

// ---- routes ---------------------------------------------------------------------------------
const form = (fields) => new URLSearchParams(fields).toString();
const mcp = (id, name, args) =>
  JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
const routes = [
  { name: "feed", host: "crew.localhost", path: "/", expect: [200] },
  { name: "event-3", path: setup.eventPath, expect: [200] },
  { name: "event-3", auth: "user", path: setup.eventPath, expect: [200] },
  { name: "event-dense", path: setup.densePath, expect: [200] },
  { name: "event-dense", auth: "user", path: setup.densePath, expect: [200] },
  { name: "session", auth: "user", path: setup.sessionPath, expect: [200] },
  {
    name: "enroll-post",
    method: "POST",
    path: setup.sessionPath,
    body: (n) => form({ [`user_${setup.userId}`]: n % 2 === 0 ? "enroll" : "cancel" }),
    headers: { "content-type": "application/x-www-form-urlencoded", origin },
    auth: "poster",
    prime: true,
    expect: [302, 303],
  },
  { name: "panel-facilitators", auth: "manager", path: setup.facilitatorsPath, expect: [200] },
  { name: "timetable", auth: "manager", path: setup.timetablePath, expect: [200] },
  { name: "proposals", auth: "manager", path: setup.proposalsPath, expect: [200] },
  { name: "board", path: "/board/", expect: [200] },
  { name: "board", auth: "user", path: "/board/", expect: [200] },
  { name: "profile", auth: "user", path: "/crowd/profile/", expect: [200] },
  {
    name: "mcp-read",
    method: "POST",
    path: "/mcp/organizer/",
    body: (n) => mcp(n, "get_event", { slug: setup.mcpEvent }),
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${setup.mcpToken}`,
      accept: "application/json",
    },
    expect: [200],
    check: (body) => /"isError":\s*false/.test(body),
  },
  {
    name: "mcp-write",
    method: "POST",
    path: "/mcp/organizer/",
    body: (n) => mcp(n, "update_event", { description: `Benchmark write ${n % 2}` }),
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${setup.mcpToken}`,
      accept: "application/json",
    },
    expect: [200],
    check: (body) => /"isError":\s*false/.test(body),
  },
  { name: "healthz", path: "/healthz/", expect: [200] },
];
// What the front door is measured on: a small and a large page, a 5 MiB multipart upload, and
// a small and a large static file. The upload carries a CSRF cookie and no token, so Django's
// CSRF check reads and parses the whole body looking for one before it answers 403: both doors
// carry all of it and Django reads all of it.
const UPLOAD_BYTES = 5 * 2 ** 20;
const BOUNDARY = "----zagrajmy-bench";
const upload = Buffer.concat([
  Buffer.from(
    `--${BOUNDARY}\r\ncontent-disposition: form-data; name="file"; filename="five.bin"\r\ncontent-type: application/octet-stream\r\n\r\n`,
  ),
  Buffer.alloc(UPLOAD_BYTES, "z"),
  Buffer.from(`\r\n--${BOUNDARY}--\r\n`),
]);
const largestAsset = () => {
  const dir = `${ROOT}/src/ludamus/static/vite/assets`;
  const sized = readdirSync(dir).map((name) => [statSync(`${dir}/${name}`).size, name]);
  return `/static/vite/assets/${sized.toSorted((a, b) => b[0] - a[0])[0][1]}`;
};
const doorRoutes = () =>
  [
    { name: "board", path: "/board/", expect: [200] },
    { name: "event-dense", path: setup.densePath, expect: [200] },
    {
      name: "upload-5mib",
      method: "POST",
      path: "/crowd/profile/",
      body: () => upload,
      headers: {
        "content-type": `multipart/form-data; boundary=${BOUNDARY}`,
        cookie: `csrftoken=${"b".repeat(32)}`,
      },
      expect: [403],
    },
    { name: "static-small", path: "/static/brand/zagrajmy-mark.svg", expect: [200] },
    { name: "static-large", path: largestAsset(), expect: [200] },
  ].flatMap((route) => [
    { ...route, via: "django-direct", port: UPSTREAM_PORT },
    { ...route, via: "django-via-rust", port },
  ]);
// The token a browser would send: the page's own (Django's form field, the Rust page's
// csrfToken prop), with the cookies the GET set.
const primePoster = async (route) => {
  const jar = { ...users.user };
  const page = await status(`${origin}${route.path}`, { cookie: cookieHeader(jar) });
  for (const line of [page.headers["set-cookie"] ?? []].flat()) {
    const [pair] = line.split(";");
    const at = pair.indexOf("=");
    jar[pair.slice(0, at)] = pair.slice(at + 1);
  }
  const token =
    page.body.match(/name="csrfmiddlewaretoken" value="([^"]+)"/u)?.[1] ??
    page.body.match(/&quot;csrfToken&quot;:&quot;([^&]+)&quot;/u)?.[1] ??
    page.body.match(/"csrfToken":"([^"]+)"/u)?.[1];
  if (token === undefined) throw new Error(`no CSRF token on ${route.path}`);
  users.poster = jar;
  route.headers = { ...route.headers, "x-csrftoken": token };
};
const variant = (r) => `${r.name}${r.auth ? `:${r.auth === "poster" ? "user" : r.auth}` : ""}`;
const offered = frontDoor ? doorRoutes() : routes;
const chosen = o.routes
  ? offered.filter(
      (r) => o.routes.split(",").includes(variant(r)) || o.routes.split(",").includes(r.name),
    )
  : offered;

const one = (agent, route, n) =>
  new Promise((resolve) => {
    const host = `${route.host ?? "localhost"}:${port}`;
    const body = route.body?.(n);
    const headers = {
      accept: "text/html,application/xhtml+xml",
      "accept-language": "en-US,en;q=0.9",
      host,
      ...(route.auth ? { cookie: cookieHeader(users[route.auth]) } : {}),
      ...route.headers,
      ...(body === undefined ? {} : { "content-length": Buffer.byteLength(body) }),
    };
    const t0 = performance.now();
    const r = request(
      {
        agent,
        host: "127.0.0.1",
        port: route.port ?? port,
        method: route.method ?? "GET",
        path: route.path,
        headers,
      },
      (res) => {
        let bytes = 0;
        let text = route.check ? "" : null;
        res.on("data", (c) => {
          bytes += c.length;
          if (text !== null) text += c;
        });
        res.on("end", () =>
          resolve({
            ms: performance.now() - t0,
            status: res.statusCode,
            bytes,
            ok: route.expect.includes(res.statusCode) && (text === null || route.check(text)),
          }),
        );
        res.on("error", () => resolve({ ms: performance.now() - t0, status: 0, bytes, ok: false }));
      },
    );
    r.on("error", () => resolve({ ms: performance.now() - t0, status: 0, bytes: 0, ok: false }));
    if (body !== undefined) r.write(body);
    r.end();
  });

const pct = (sorted, f) =>
  sorted.length === 0
    ? null
    : sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(f * sorted.length) - 1))];

const measure = async (route, conns, pids, frontPid) => {
  const agent = new Agent({ keepAlive: true, maxSockets: conns });
  let n = 0;
  for (let i = 0; i < Number(o.warmup); i++) await one(agent, route, n++);
  const times = [];
  const statuses = {};
  let bad = 0;
  let bytes = 0;
  let peakRss = 0;
  let peakFront = 0;
  const u0 = usage(pids);
  const front0 = frontPid ? cpuOf(frontPid) : 0;
  const sampler = setInterval(() => {
    peakRss = Math.max(peakRss, usage(pids).rss);
    if (frontPid) peakFront = Math.max(peakFront, rssOf(frontPid));
  }, 250);
  const deadline = performance.now() + Number(o.duration);
  const t0 = performance.now();
  await Promise.all(
    Array.from({ length: conns }, async () => {
      while (performance.now() < deadline) {
        const s = await one(agent, route, n++);
        times.push(s.ms);
        bytes += s.bytes;
        statuses[s.status] = (statuses[s.status] ?? 0) + 1;
        if (!s.ok) bad++;
      }
    }),
  );
  const elapsed = performance.now() - t0;
  clearInterval(sampler);
  const u1 = usage(pids);
  peakRss = Math.max(peakRss, u1.rss);
  agent.destroy();
  times.sort((a, b) => a - b);
  const r2 = (x) => (x === null ? null : Math.round(x * 100) / 100);
  return {
    requests: times.length,
    rps: Math.round((times.length / (elapsed / 1000)) * 10) / 10,
    p50: r2(pct(times, 0.5)),
    p95: r2(pct(times, 0.95)),
    p99: r2(pct(times, 0.99)),
    rss: peakRss,
    ...(frontPid
      ? {
          rss_front: peakFront,
          cpu_front_ms_per_request: times.length
            ? r2(((cpuOf(frontPid) - front0) * 1000) / times.length)
            : null,
        }
      : {}),
    cpu_ms_per_request: times.length ? r2(((u1.cpu - u0.cpu) * 1000) / times.length) : null,
    bytes: times.length ? Math.round(bytes / times.length) : 0,
    statuses,
    unexpected: bad,
  };
};

// ---- main -----------------------------------------------------------------------------------
const commit =
  o.commit ??
  execFileSync("git", ["-C", ROOT, "rev-parse", "--short=9", "HEAD"], { encoding: "utf8" }).trim();
let facts;
try {
  prepareDatabase();
  facts = await boot();
  const load0 = loadavg()[0];
  const common = {
    label: o.label,
    server: server.startsWith("rust") ? "rust" : frontDoor ? "front-door" : "django",
    database,
    round: Number(o.round),
    commit,
    ssr: server.startsWith("rust"),
  };
  appendFileSync(
    o.out,
    `${JSON.stringify({ ...common, kind: "boot", cold_start_ms: Math.round(facts.coldStartMs), sidecar_start_ms: facts.sidecarStartMs ? Math.round(facts.sidecarStartMs) : null, first_dense_page_ms: Math.round(facts.firstDensePageMs), first_dense_status: facts.firstDenseStatus, idle_rss: usage(facts.pids).rss, load1: load0 })}\n`,
  );
  const sessionFiles = () =>
    server.startsWith("rust") || frontDoor
      ? readdirSync(`${RUST}/storage/framework/sessions`).length
      : null;
  for (const route of chosen) {
    for (const conns of o.conns.split(",").map(Number)) {
      if (route.prime) await primePoster(route);
      const result = await measure(route, conns, facts.pids, frontDoor ? facts.frontPid : null);
      const row = {
        ...common,
        ...(route.via ? { server: route.via } : {}),
        kind: "load",
        route: variant(route),
        method: route.method ?? "GET",
        path: route.path,
        connections: conns,
        ...result,
        load1: loadavg()[0],
        session_files: sessionFiles(),
      };
      appendFileSync(o.out, `${JSON.stringify(row)}\n`);
      console.log(
        `${route.via ?? server} r${o.round} ${variant(route).padEnd(22)} c${String(conns).padEnd(3)} ${String(result.rps).padStart(8)} rps p50 ${result.p50} p95 ${result.p95} p99 ${result.p99} ${JSON.stringify(result.statuses)}${result.unexpected ? ` UNEXPECTED ${result.unexpected}` : ""}`,
      );
    }
  }
} finally {
  await stopAll();
}
// Per route, what the server's own wide events say: queries, query time, handler time.
if (server.startsWith("rust") || frontDoor) {
  const { createInterface } = await import("node:readline");
  const { createReadStream } = await import("node:fs");
  const byPath = new Map();
  for await (const line of createInterface({ input: createReadStream(logPath) })) {
    const at = line.indexOf("fields={");
    if (at < 0 || !line.includes("wide_event:")) continue;
    try {
      const f = JSON.parse(line.slice(at + 7));
      const k = `${f.method} ${f.path}`;
      if (!byPath.has(k)) byPath.set(k, { q: [], dbms: [], ms: [], up: [] });
      const e = byPath.get(k);
      e.q.push(f.db_queries);
      e.dbms.push(f.db_ms);
      e.ms.push(f.duration_ms);
      if (f.upstream_ms !== undefined) e.up.push(f.upstream_ms);
    } catch {}
  }
  const med = (xs) => xs.toSorted((a, b) => a - b)[xs.length >> 1];
  for (const [k, e] of byPath) {
    appendFileSync(
      o.out,
      `${JSON.stringify({ label: o.label, server: frontDoor ? "front-door" : "rust", database, round: Number(o.round), commit, kind: "wide", path: k, requests: e.q.length, db_queries: med(e.q), db_ms: med(e.dbms), duration_ms: med(e.ms), ...(e.up.length ? { upstream_ms: med(e.up) } : {}) })}\n`,
    );
  }
}
if (!process.env.KEEP_LOG) rmSync(logPath, { force: true });
