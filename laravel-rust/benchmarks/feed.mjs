// From laravel-rust with public/build present:
// node benchmarks/feed.mjs /path/to/main/zagrajmy-rust target/release/zagrajmy-rust
// Compare an anonymous Inertia visit to a sphere with one upcoming event and a growing archive.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { get } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as wait } from "node:timers/promises";

const port = Number(process.env.BENCH_PORT ?? 8194);
const description = `### Open table at the library

Join us for an **evening of role-playing games**. No prior experience is needed.
Bring a pencil and a notebook, or borrow some at our desk.

- Check in at the registration desk at 17:30.
- Pick up a character sheet and dice.
- Meet your game master and fellow players at 18:00.
- Let us know about accessibility needs in advance.

See [the full schedule](https://example.com/events/) for details and signup information.
`;

// Four rounds, with a sign-up link for each of the six tables.
const schedule = ["10:00", "13:00", "16:00", "19:00"]
  .map((time, round) => {
    const games = [
      "The Sunken City",
      "Mountain Pass",
      "Winter Court",
      "Midnight Train",
      "Island of Fog",
      "Lost Maps",
    ];
    const tables = games.map(
      (game, i) =>
        `- **Table ${i + 1}** [${game}](https://example.com/session/${round * 6 + i + 1}/) - *${i % 2 ? "Experienced" : "Beginners"}*, 4 seats`,
    );
    return [`### ${time}`, ...tables].join("\n");
  })
  .join("\n\n");

function seed(db) {
  db.exec(`INSERT INTO django_site (id, name, domain) VALUES (1, 'Base', 'base.test'), (2, 'Feed', 'feed.test');
    INSERT INTO sphere (id, name, site_id, allow_facilitator_session_edit, logo, logo_original_name,
        encounters_policy, event_cover_buttons_at_bottom, visibility, parley_enabled,
        parley_events_enabled, parley_organizers_enabled, require_session_space)
    VALUES (1, 'Base', 1, FALSE, '', '', 'none', FALSE, 'public', FALSE, FALSE, FALSE, FALSE),
           (2, 'Feed', 2, FALSE, '', '', 'none', FALSE, 'public', FALSE, FALSE, FALSE, FALSE);`);
}

function populate(db, count, text) {
  db.exec("BEGIN; DELETE FROM event");
  const insert = db.prepare(`INSERT INTO event (id, name, slug, description, start_time, end_time,
    publication_time, sphere_id, cover_image, logo, auto_confirm_sessions, use_session_cover_placeholders,
    use_participants_label, cover_image_original_name, logo_original_name, address, visibility)
    VALUES (?, ?, ?, ?, datetime('2025-01-01', ?), datetime('2025-01-01 03:00:00', ?),
            '1990-01-01 00:00:00', 2, '', '', FALSE, FALSE, FALSE, '', '', '', 'public')`);
  for (let i = 0; i < count; i++) {
    insert.run(count - i, `Meetup ${i}`, `meetup-${i}`, text, `-${i} days`, `-${i} days`);
  }
  insert.run(50001, "Future", "future", "Upcoming", "+70 years", "+70 years");
  db.exec("COMMIT; ANALYZE event");
}

function visit(version = "") {
  const headers = { host: "feed.test", "X-Inertia": "true", "X-Inertia-Version": version };
  return new Promise((resolve, reject) => {
    get({ hostname: "127.0.0.1", port, headers }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => (body += chunk));
      response.on("end", () =>
        resolve({ status: response.statusCode, headers: response.headers, body }),
      );
      response.on("error", reject);
    }).on("error", reject);
  });
}

async function measure(db, version, bin, expected) {
  for (const text of ["", description, description.repeat(4), schedule]) {
    // The nonempty archives share their 24 visible cards, including id-based cover art.
    for (const count of text ? [24, 104, 484] : [0, 24, 104, 484]) {
      const key = count ? text : null;
      populate(db, count, text);
      const times = [];
      for (let i = 0; i < 24; i++) {
        const start = performance.now();
        const response = await visit(version);
        if (i >= 3) times.push(performance.now() - start);
        assert.equal(response.status, 200);
        const { past, upcoming } = JSON.parse(response.body).props;
        assert.equal(past.length, Math.min(24, count));
        assert.equal(upcoming.length, 1);
        if (!expected.has(key)) expected.set(key, { past, upcoming });
        assert.deepEqual({ past, upcoming }, expected.get(key));
      }
      times.sort((a, b) => a - b);
      console.log(bin, {
        count,
        bytes: text.length,
        medianMs: +times[10].toFixed(2),
        p95Ms: +times[19].toFixed(2),
      });
    }
  }
}

async function run(bin, expected) {
  const dir = mkdtempSync(join(tmpdir(), "zagrajmy-feed-"));
  const file = join(dir, "feed.sqlite3");
  const env = {
    ENV: "test",
    ALLOWED_HOSTS: "feed.test,base.test",
    ROOT_DOMAIN: "base.test",
    SESSION_DRIVER: "cookie",
    SECRET_KEY: "benchmark-only",
    SERVER_HOST: "127.0.0.1",
    SERVER_PORT: String(port),
    DB_CONNECTION: "sqlite",
    DATABASE_URL: `sqlite://${file}?mode=rwc`,
    LOG_LEVEL: "error",
    INERTIA_SSR: "false",
    SCHEDULER_MODE: "cron",
  };
  try {
    execFileSync(bin, ["migrate", "--force"], { env });
    const db = new DatabaseSync(file);
    try {
      seed(db);
      const server = spawn(bin, ["serve"], { env, stdio: ["ignore", "ignore", "inherit"] });
      try {
        for (let attempt = 0; attempt < 100; attempt++) {
          const first = await visit().catch(() => null);
          if (first) return await measure(db, first.headers["x-inertia-version"], bin, expected);
          if (server.exitCode !== null) break;
          await wait(50);
        }
        throw new Error("Feed server did not start");
      } finally {
        if (server.kill()) await once(server, "exit");
      }
    } finally {
      db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const expected = new Map();
const binaries = process.argv.slice(2);
for (const bin of binaries.length ? binaries : ["target/release/zagrajmy-rust"]) {
  await run(bin, expected);
}
