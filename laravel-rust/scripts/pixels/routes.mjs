// The GET routes to compare: PARITY.md's URL table with every `{}` filled from the seed.

import { readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const rust = path.resolve(import.meta.dirname, "../..");

// The organizer's sphere on the e2e seed (localhost:8000).
const SPHERE = 1;

// Signed or hashed tokens cannot be read back from the seed: both servers get one that is
// not valid, and the page compared is the one that says so.
const INVALID_TOKEN = "pixels-invalid-token";

const eventWith = (table) =>
  `SELECT e.slug FROM event e WHERE e.sphere_id = ${SPHERE} ORDER BY (SELECT COUNT(*) FROM ${table} c WHERE c.event_id = e.id) DESC, e.id LIMIT 1`;

// NOTE: the alias keeps two columns named `slug` apart; node:sqlite returns one key for both.
const child = (table, column, extra = "") =>
  `SELECT e.slug, c.${column} AS child FROM ${table} c JOIN event e ON e.id = c.event_id WHERE e.sphere_id = ${SPHERE} ${extra} ORDER BY c.id LIMIT 1`;

const PANEL_EVENT = "sunhaven-festival";
const PUBLIC_EVENT = "autumn-open";

// First match wins. A string is SQL whose first row fills the placeholders in order; an array
// is used as it is; null skips the route with the reason given.
const RESOLVERS = [
  [/^\/tools\/\{\}$/, "SELECT slug FROM external_tool WHERE is_active = 1 LIMIT 1"],
  [/^\/board\/\{\}/, "SELECT id FROM listing ORDER BY id LIMIT 1"],
  [/^\/chronology\/\{\*\}$/, ["upcoming"]],
  [/^\/media\/\{\*\}$/, null, "binary files, not a page"],
  [/^\/crowd\/profile\/parties\/\{\}$/, "SELECT id FROM party ORDER BY id LIMIT 1"],
  [/^\/crowd\/(claim|email\/link|parties\/join)\/\{\}$/, [INVALID_TOKEN]],
  [/^\/dashboard\/unsubscribe\/\{\}$/, [INVALID_TOKEN]],
  [/^\/parley\/mentions\/unsubscribe\/\{\}$/, [INVALID_TOKEN]],
  [/^\/multiverse\/join\/\{\}$/, [INVALID_TOKEN]],
  [/^\/offer\/\{\}\/claim$/, [INVALID_TOKEN]],
  [/^\/e\/\{\}/, "SELECT share_code FROM encounter WHERE creator_id = 1 ORDER BY id LIMIT 1"],
  [
    /^\/encounters\/\{\}\/edit$/,
    "SELECT id FROM encounter WHERE creator_id = 1 ORDER BY id LIMIT 1",
  ],
  [
    /^\/event\/\{\}\/session\/\{\}\/accept$/,
    "SELECT e.slug, s.id FROM session s JOIN event e ON e.id = s.event_id WHERE e.slug = 'accept-lab' ORDER BY s.id LIMIT 1",
  ],
  [
    /^\/event\/\{\}\/session\/\{\}\/edit$/,
    "SELECT e.slug, s.id FROM session s JOIN event e ON e.id = s.event_id WHERE s.presenter_id = 1 ORDER BY s.id LIMIT 1",
  ],
  [
    /^\/event\/\{\}\/session\/\{\}\/enrollment/,
    "SELECT e.slug, s.id FROM session s JOIN event e ON e.id = s.event_id WHERE s.title = 'Seat Available Demo'",
  ],
  [
    /^\/event\/\{\}\/tickets\/orders\/\{\}\/claim\/\{\}$/,
    "SELECT e.slug, o.reference, 'pixels-invalid-token' FROM ticket_order o JOIN event e ON e.id = o.event_id WHERE o.reference = 'e2e-unclaimed'",
  ],
  [
    /^\/event\/\{\}\/tickets\/orders\/\{\}$/,
    "SELECT e.slug, o.reference FROM ticket_order o JOIN event e ON e.id = o.event_id WHERE o.reference = 'e2e-paid'",
  ],
  [/^\/event\/\{\}\/tickets$/, ["ticket-fair"]],
  [/^\/event\/\{\}\/session\/propose$/, eventWith("proposal_category")],
  [/^\/event\/\{\}/, [PUBLIC_EVENT]],
  [
    /^\/multiverse\/panel\/announcements\/\{\}/,
    `SELECT id FROM announcement WHERE sphere_id = ${SPHERE} ORDER BY id LIMIT 1`,
  ],
  [
    /^\/multiverse\/panel\/connections\/\{\}/,
    `SELECT id FROM connection WHERE sphere_id = ${SPHERE} ORDER BY id LIMIT 1`,
  ],
  [
    /^\/multiverse\/panel\/guilds\/\{\}/,
    `SELECT id FROM guild WHERE sphere_id = ${SPHERE} ORDER BY id LIMIT 1`,
  ],
  [
    /^\/multiverse\/panel\/chats\/\{\}\/\{\}$/,
    "SELECT kind, id FROM parley_conversation ORDER BY id LIMIT 1",
  ],
  [/^\/staff\/cases\/\{\}$/, "SELECT id FROM moderation_case ORDER BY id LIMIT 1"],
  [/^\/panel\/event\/\{\}\/cfp\/personal-data\/\{\}\/edit$/, child("personal_data_field", "slug")],
  [/^\/panel\/event\/\{\}\/cfp\/personal-data/, eventWith("personal_data_field")],
  [/^\/panel\/event\/\{\}\/cfp\/session-fields\/\{\}\/edit$/, child("session_field", "slug")],
  [/^\/panel\/event\/\{\}\/cfp\/session-fields/, eventWith("session_field")],
  [
    /^\/panel\/event\/\{\}\/cfp\/\{\}$/,
    child("proposal_category", "slug", `AND e.slug = '${PANEL_EVENT}'`),
  ],
  [/^\/panel\/event\/\{\}\/discounts\/\{\}\/(assign|edit)$/, child("discount", "id")],
  [/^\/panel\/event\/\{\}\/settings\/discounts\/\{\}\/edit$/, child("discount_rule", "id")],
  [/^\/panel\/event\/\{\}\/(export|import)\/\{\}/, child("event_integration", "id")],
  [/^\/panel\/event\/\{\}\/(export|import)$/, eventWith("event_integration")],
  [
    /^\/panel\/event\/\{\}\/settings\/integrations\/\{\}\/(edit|delete)$/,
    child("event_integration", "id"),
  ],
  [/^\/panel\/event\/\{\}\/settings\/integrations/, eventWith("event_integration")],
  [
    /^\/panel\/event\/\{\}\/facilitators\/\{\}/,
    child("facilitator", "slug", `AND e.slug = '${PANEL_EVENT}' AND c.deleted_at IS NULL`),
  ],
  [
    /^\/panel\/event\/\{\}\/proposals\/\{\}/,
    child("session", "id", `AND e.slug = '${PANEL_EVENT}' AND c.deleted_at IS NULL`),
  ],
  [
    /^\/panel\/event\/\{\}\/timetable\/parts\/session\/\{\}$/,
    child("session", "id", `AND e.slug = '${PANEL_EVENT}' AND c.deleted_at IS NULL`),
  ],
  [/^\/panel\/event\/\{\}\/settings\/availability\/\{\}\/edit$/, child("time_slot", "id")],
  [/^\/panel\/event\/\{\}\/settings\/availability/, eventWith("time_slot")],
  [
    /^\/panel\/event\/\{\}\/settings\/cover-designs\/\{\}\/images\/\{\}$/,
    null,
    "binary files, not a page",
  ],
  [/^\/panel\/event\/\{\}\/settings\/cover-designs$/, eventWith("cover_design")],
  [/^\/panel\/event\/\{\}\/settings\/enrollment\/\{\}\/edit$/, child("enrollment_config", "id")],
  [/^\/panel\/event\/\{\}\/settings\/enrollment/, eventWith("enrollment_config")],
  [/^\/panel\/event\/\{\}\/tickets\/\{\}\/edit$/, child("ticket_type", "id")],
  [/^\/panel\/event\/\{\}\/tickets/, eventWith("ticket_type")],
  [
    /^\/panel\/event\/\{\}\/tracks\/\{\}\/edit$/,
    child("track", "slug", `AND e.slug = '${PANEL_EVENT}'`),
  ],
  [
    /^\/panel\/event\/\{\}\/venues\/\{\}\/(create|do\/copy|edit)$/,
    child("space", "id", `AND e.slug = '${PANEL_EVENT}'`),
  ],
  [/^\/panel\/event\/\{\}/, [PANEL_EVENT]],
];

// GETs that change state: comparing them would mutate the seed under the rest of the run.
const SIDE_EFFECTS = [
  [
    /\/do\/(login|logout|reset|unsubscribe|activate|cancel|open|resume|return)(\/|$)/,
    "a GET that changes state or leaves the site",
  ],
  [/^\/crowd\/auth\//, "the AuthKit hand-off: redirects off the machine"],
  [/^\/anonymous\/do\/reset$/, "a GET that changes state"],
];

const parityRoutes = () => {
  const table = readFileSync(path.join(rust, "PARITY.md"), "utf8")
    .split("## URL patterns")[1]
    .split("\n## ")[0];
  const routes = new Map();
  for (const line of table.split("\n")) {
    const match = /^\| `(GET|ANY) ([^`]+)` \(`([^`]+)`\) \| ([a-z ]+) \| (.*) \|$/.exec(line);
    if (match === null) {
      continue;
    }
    const [, , template, view, status, note] = match;
    if (!routes.has(template)) {
      routes.set(template, { note, status, template, view });
    }
  }
  return [...routes.values()];
};

/** Every GET route of the parity table as `{ template, url }` or `{ template, skipped }`. */
export const resolveRoutes = (seed) => {
  const db = new DatabaseSync(seed, { readOnly: true });
  const resolved = [];
  for (const route of parityRoutes()) {
    const { template } = route;
    if (template.startsWith("/admin")) {
      continue;
    }
    if (route.status !== "ported") {
      resolved.push({ skipped: `${route.status}: ${route.note}`, template });
      continue;
    }
    const effect = SIDE_EFFECTS.find(([pattern]) => pattern.test(template));
    if (effect !== undefined) {
      resolved.push({ skipped: effect[1], template });
      continue;
    }
    if (!template.includes("{")) {
      resolved.push({ template, url: template });
      continue;
    }
    const resolver = RESOLVERS.find(([pattern]) => pattern.test(template));
    if (resolver === undefined || resolver[1] === null) {
      resolved.push({ skipped: resolver?.[2] ?? "no id resolver for this route", template });
      continue;
    }
    const values = Array.isArray(resolver[1])
      ? resolver[1]
      : Object.values(db.prepare(resolver[1]).get() ?? {});
    const holes = template.match(/\{\*?\}/g).length;
    if (values.length < holes) {
      resolved.push({ skipped: "the e2e seed has no row for it", template });
      continue;
    }
    let index = 0;
    resolved.push({
      template,
      url: template.replace(/\{\*?\}/g, () => encodeURIComponent(String(values[index++]))),
    });
  }
  db.close();
  return resolved;
};

/**
 * Pages worth a look beyond one id per route: every event with a programme, the enrolment
 * page in each seat state the seed has, error pages and another sphere's front page.
 */
export const extraPages = (seed) => {
  const db = new DatabaseSync(seed, { readOnly: true });
  const pages = [];
  for (const { slug } of db
    .prepare(
      `SELECT e.slug FROM event e WHERE e.sphere_id = ${SPHERE} AND EXISTS (SELECT 1 FROM session s WHERE s.event_id = e.id) ORDER BY e.id`,
    )
    .all()) {
    if (slug !== PUBLIC_EVENT) {
      pages.push({
        roles: ["anonymous", "player"],
        template: "/event/{} (each event)",
        url: `/event/${slug}`,
      });
    }
  }
  const states = [
    "enroll-states",
    "slot-states",
    "closed-enrollment",
    "waitlist-demo",
    "early-access",
    "lone-table",
    "hearth-night",
    "past-convention",
  ];
  for (const { id, slug } of db
    .prepare(
      `SELECT e.slug, s.id FROM session s JOIN event e ON e.id = s.event_id WHERE e.slug IN (${states.map((state) => `'${state}'`).join(",")}) AND s.deleted_at IS NULL ORDER BY s.id`,
    )
    .all()) {
    pages.push({
      roles: ["anonymous", "player"],
      template: "/event/{}/session/{}/enrollment (seat states)",
      url: `/event/${slug}/session/${id}/enrollment`,
    });
  }
  for (const slug of ["worst-case", "worst-case-empty", "kapitularz-2025-anonymized"]) {
    for (const tail of [
      "",
      "/proposals",
      "/facilitators",
      "/timetable",
      "/venues",
      "/tracks",
      "/cfp",
    ]) {
      pages.push({
        roles: ["organizer"],
        template: `/panel/event/{}${tail} (${slug})`,
        url: `/panel/event/${slug}${tail}`,
      });
    }
  }
  pages.push(
    {
      expand: true,
      roles: ["anonymous", "player"],
      template: "404 page",
      url: "/pixels-no-such-page",
    },
    {
      expand: true,
      roles: ["anonymous", "player"],
      template: "404 event",
      url: "/event/pixels-no-such-event",
    },
    {
      expand: true,
      roles: ["player"],
      template: "403 page (player on the sphere panel)",
      url: "/multiverse/panel",
    },
    {
      roles: ["anonymous"],
      template: "another sphere's front page",
      url: "http://crew.localhost:8000/",
    },
    {
      roles: ["anonymous"],
      template: "empty sphere's front page",
      url: "http://another.localhost:8000/",
    },
    {
      roles: ["anonymous"],
      template: "feed sphere's front page",
      url: "http://feed.localhost:8000/",
    },
  );
  db.close();
  return pages;
};
