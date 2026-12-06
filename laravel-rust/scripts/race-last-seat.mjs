// Fires N concurrent one-click enrolls at a session with one seat left and reports who got it.
// Runs the release server on a copy of a seeded e2e database (port 8041, no SSR: the footer
// POST answers JSON), then stops it. The cookies come from tests/e2e/.auth-state*.json, which
// must belong to that database's seed.
//
// Usage: node laravel-rust/scripts/race-last-seat.mjs [N]   (E2E_SEED_DB names the seed copy)

import { spawn } from "node:child_process";
import { copyFileSync, createWriteStream, globSync, readFileSync, rmSync } from "node:fs";
import { request } from "node:http";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { inflateSync } from "node:zlib";

const root = path.resolve(import.meta.dirname, "../..");
const seed = process.env.E2E_SEED_DB ?? path.join(root, "dev.e2e.sqlite3");
const copy = path.join(root, "laravel-rust", "storage", "race.sqlite3");
const port = 8041;
const count = Number(process.argv[2] ?? 8);

for (const suffix of ["", "-wal", "-shm"]) {
  rmSync(copy + suffix, { force: true });
}
copyFileSync(seed, copy);
const db = new DatabaseSync(copy);
const { id: sessionId, slug } = db
  .prepare(
    "SELECT s.id AS id, e.slug AS slug FROM session s JOIN event e ON e.id = s.event_id WHERE s.title = 'Seat Available Demo'",
  )
  .get();
db.prepare("UPDATE session SET participants_limit = 1 WHERE id = ?").run(sessionId);
db.prepare("DELETE FROM session_participant WHERE session_id = ?").run(sessionId);

// Django's signed session payload: base64 JSON, zlib-compressed when it starts with a dot.
const userOf = (key) => {
  const row = db.prepare("SELECT session_data FROM django_session WHERE session_key = ?").get(key);
  if (!row) {
    return null;
  }
  const payload = row.session_data.split(":")[0];
  const raw = Buffer.from(payload.replace(/^\./, ""), "base64url");
  const data = JSON.parse((payload.startsWith(".") ? inflateSync(raw) : raw).toString());
  return data._auth_user_id ? Number(data._auth_user_id) : null;
};

const people = [];
for (const file of globSync(path.join(root, "tests", "e2e", ".auth-state*.json")).toSorted()) {
  const cookie = (JSON.parse(readFileSync(file, "utf8")).cookies ?? []).find(
    (candidate) => candidate.name === "sessionid" && candidate.domain === "localhost",
  );
  const user = cookie ? userOf(cookie.value) : null;
  if (user !== null && !people.some((person) => person.user === user)) {
    people.push({ sessionid: cookie.value, user });
  }
}
people.splice(count);
db.close();

const secret = readFileSync(path.join(root, ".env.e2e"), "utf8")
  .split("\n")
  .find((line) => line.startsWith("SECRET_KEY="))
  .slice("SECRET_KEY=".length)
  .replaceAll('"', "");
const server = spawn(path.join(root, "laravel-rust", "target", "release", "zagrajmy-rust"), [], {
  cwd: path.join(root, "laravel-rust"),
  env: {
    ...process.env,
    APP_DEBUG: "false",
    APP_ENV: "production",
    DATABASE_URL: `sqlite://${copy}?mode=rw`,
    DJANGO_SECRET_KEY: secret,
    INERTIA_SSR: "false",
    LOG_LEVEL: "info",
    SERVER_PORT: String(port),
  },
  stdio: ["ignore", "pipe", "pipe"],
});
const log = createWriteStream(path.join(root, "laravel-rust", "storage", "race-server.log"));
server.stdout.pipe(log);
server.stderr.pipe(log);

const post = (person) =>
  new Promise((resolve, reject) => {
    const started = performance.now();
    const call = request(
      {
        host: "127.0.0.1",
        port,
        method: "POST",
        path: `/event/${slug}/session/${sessionId}/enrollment/`,
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
          Cookie: `sessionid=${person.sessionid}`,
          Host: "localhost:8000",
          "Sec-Fetch-Site": "same-origin",
          "X-Enroll-Footer": "1",
        },
      },
      (response) => {
        let body = "";
        response.on("data", (chunk) => (body += chunk));
        response.on("end", () =>
          resolve({
            ...person,
            code: response.statusCode,
            body,
            ms: Math.round(performance.now() - started),
          }),
        );
      },
    );
    call.on("error", reject);
    call.end(`user_${person.user}=enroll`);
  });

try {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const up = await fetch(`http://127.0.0.1:${port}/healthz/`).then(
      (response) => response.ok,
      () => false,
    );
    if (up) {
      break;
    }
    await delay(250);
  }
  const results = await Promise.all(people.map(post));
  for (const result of results) {
    const answer = result.code === 200 ? JSON.parse(result.body) : {};
    console.log(
      `user ${result.user}: HTTP ${result.code} status=${answer.status} ${result.ms} ms ${(answer.error ?? "").slice(0, 60)}`,
    );
  }
} finally {
  server.kill("SIGTERM");
}

const after = new DatabaseSync(copy);
const rows = after
  .prepare("SELECT user_id, status FROM session_participant WHERE session_id = ?")
  .all(sessionId);
const seated = rows.filter((row) => row.status === "confirmed").length;
console.log(
  `session ${sessionId}, limit 1: ${people.length} concurrent submits, ${seated} confirmed`,
);
console.log(seated === 1 ? "OK: one seat taken" : "FAIL: overbooked or empty");
process.exitCode = seated === 1 ? 0 : 1;
