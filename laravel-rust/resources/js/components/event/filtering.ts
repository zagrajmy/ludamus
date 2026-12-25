// Django's session-filters.ts, ported from the rendered cards to the same
// data-* map each session carries: the URL codecs, the options the panel
// offers, the matching, and the chips.

import { normalizeText, type Session, sessionAttributes, type TagField } from "./schedule";

export type Filters = {
  q: string;
  enrollment: boolean;
  hideEnded: boolean;
  status: string;
  space: string[];
  age: string;
  ageMin: string;
  day: string;
  hour: string;
  track: string[];
  category: string[];
  host: string[];
  tags: Record<string, string>;
};

export const emptyFilters: Filters = {
  q: "",
  enrollment: false,
  hideEnded: false,
  status: "",
  space: [],
  age: "",
  ageMin: "",
  day: "",
  hour: "",
  track: [],
  category: [],
  host: [],
  tags: {},
};

export type Option = { value: string; label: string };

const VENUE_PREFIX = "venue:";
const TAG_PREFIX = "tag-";
const AGE_LIMIT = 99;

/** Django's stringListParam: a JSON array of strings, or one bare value. */
export function parseList(raw: string | null): string[] {
  if (!raw) {
    return [];
  }
  try {
    const values: unknown = JSON.parse(raw);
    if (!Array.isArray(values)) {
      return [raw];
    }
    const strings = values.filter(
      (value): value is string => typeof value === "string" && value !== "",
    );
    return [...new Set(strings)];
  } catch {
    return [raw];
  }
}

/** Django's ageParam: an integer from 0 to 99, anything else is no filter. */
export function parseAge(raw: string | null): number | null {
  if (!raw?.trim()) {
    return null;
  }
  const value = Number(raw);
  return Number.isInteger(value) && value >= 0 && value <= AGE_LIMIT ? value : null;
}

const MULTIPLE = ["space", "track", "category", "host"] as const;
const SINGLE = { status: "status", ageMin: "age-min", day: "day", hour: "hour" } as const;

/** The names a same-page filter link may set and still be applied in place. */
export function isFilterParam(name: string, tagFields: TagField[]): boolean {
  const fixed = ["q", "enrollment", "hide-ended", "age", ...MULTIPLE, ...Object.values(SINGLE)];
  return fixed.includes(name) || tagFields.some((field) => name === `${TAG_PREFIX}${field.slug}`);
}

/** Read the query string the way Django's mirror reads it back into the controls. */
export function readFilters(search: string, base: Filters = emptyFilters): Filters {
  const params = new URLSearchParams(search);
  const age = parseAge(params.get("age"));
  const flag = (name: string) => {
    const raw = params.get(name);
    return raw !== null && raw !== "";
  };
  const tags: Record<string, string> = {};
  for (const [name, value] of params) {
    if (name.startsWith(TAG_PREFIX) && value !== "") {
      tags[name.slice(TAG_PREFIX.length)] = value;
    }
  }
  return {
    ...base,
    q: params.get("q") ?? "",
    enrollment: flag("enrollment"),
    hideEnded: flag("hide-ended"),
    status: params.get(SINGLE.status) ?? "",
    space: parseList(params.get("space")),
    age: age === null ? "" : String(age),
    ageMin: params.get(SINGLE.ageMin) ?? "",
    day: params.get(SINGLE.day) ?? "",
    hour: params.get(SINGLE.hour) ?? "",
    track: parseList(params.get("track")),
    category: parseList(params.get("category")),
    host: parseList(params.get("host")),
    tags,
  };
}

/** Apply only the parameters a link names, leaving every other filter as it is. */
export function applyParams(filters: Filters, params: URLSearchParams): Filters {
  const named = readFilters(params.toString());
  const next: Filters = { ...filters, tags: { ...filters.tags } };
  const assign = <K extends keyof Filters>(key: K, name: string) => {
    if (params.has(name)) {
      next[key] = named[key];
    }
  };
  assign("q", "q");
  assign("enrollment", "enrollment");
  assign("hideEnded", "hide-ended");
  assign("age", "age");
  for (const key of MULTIPLE) {
    assign(key, key);
  }
  for (const [key, name] of Object.entries(SINGLE) as [keyof typeof SINGLE, string][]) {
    assign(key, name);
  }
  for (const [name, value] of params) {
    if (name.startsWith(TAG_PREFIX)) {
      next.tags[name.slice(TAG_PREFIX.length)] = value;
    }
  }
  return next;
}

/** Mirror the filters into the address bar, leaving every other parameter alone. */
export function filtersUrl(filters: Filters, href: string): URL {
  const url = new URL(href);
  const set = (name: string, value: string | null) => {
    if (value === null || value.trim() === "") {
      url.searchParams.delete(name);
    } else {
      url.searchParams.set(name, value);
    }
  };
  const list = (values: string[]) => (values.length > 0 ? JSON.stringify(values) : null);
  const age = parseAge(filters.age);
  set("q", filters.q);
  set("enrollment", filters.enrollment ? "1" : null);
  set("hide-ended", filters.hideEnded ? "1" : null);
  set("status", filters.status);
  set("space", list(filters.space));
  set("age", age === null ? null : String(age));
  set("age-min", filters.ageMin);
  set("day", filters.day);
  set("hour", filters.hour);
  set("track", list(filters.track));
  set("category", list(filters.category));
  for (const name of Array.from(url.searchParams.keys())) {
    if (name.startsWith(TAG_PREFIX) && !(name.slice(TAG_PREFIX.length) in filters.tags)) {
      url.searchParams.delete(name);
    }
  }
  for (const [slug, value] of Object.entries(filters.tags)) {
    set(`${TAG_PREFIX}${slug}`, value);
  }
  set("host", list(filters.host));
  return url;
}

export function writeFilters(filters: Filters) {
  const url = filtersUrl(filters, globalThis.location.href);
  if (url.href !== globalThis.location.href) {
    globalThis.history.replaceState(globalThis.history.state, "", url);
  }
}

export type Choices = {
  spaces: Option[];
  /** How many distinct rooms the schedule uses; one is nothing to pick between. */
  roomCount: number;
  ages: Option[];
  /** Distinct minimum ages, unrestricted included. */
  ageCount: number;
  days: Option[];
  hours: Option[];
  tracks: Option[];
  categories: Option[];
  hosts: Option[];
  tags: Record<string, Option[]>;
};

type OrderStep = [number, string, number];

function parseOrder(raw: string): OrderStep[] {
  try {
    const steps: unknown = JSON.parse(raw);
    return Array.isArray(steps)
      ? steps.filter(
          (step): step is OrderStep =>
            Array.isArray(step) &&
            step.length === 3 &&
            typeof step[0] === "number" &&
            typeof step[1] === "string" &&
            typeof step[2] === "number",
        )
      : [];
  } catch {
    return [];
  }
}

function compareOrder(left: OrderStep[], right: OrderStep[]): number {
  for (let index = 0; index < Math.min(left.length, right.length); index += 1) {
    const [leftOrder, leftName, leftId] = left[index];
    const [rightOrder, rightName, rightId] = right[index];
    if (leftOrder !== rightOrder) {
      return leftOrder - rightOrder;
    }
    if (leftName !== rightName) {
      return leftName < rightName ? -1 : 1;
    }
    if (leftId !== rightId) {
      return leftId - rightId;
    }
  }
  return left.length - right.length;
}

/** Distinct values of one data attribute, first-seen label kept. */
function distinct(sessions: Session[], key: string, labelKey = key): Map<string, string> {
  const values = new Map<string, string>();
  for (const session of sessions) {
    const value = sessionAttributes(session)[key];
    if (value && !values.has(value)) {
      values.set(value, sessionAttributes(session)[labelKey] || value);
    }
  }
  return values;
}

const asOptions = (entries: Iterable<[string, string]>): Option[] =>
  [...entries].map(([value, label]) => ({ value, label }));

/** The tag values the cards use, per field slug, read off data-tag-categories. */
function usedTags(sessions: Session[]): Map<string, Set<string>> {
  const used = new Map<string, Set<string>>();
  for (const session of sessions) {
    for (const pair of (sessionAttributes(session)["data-tag-categories"] ?? "").split(";")) {
      const [slug, value] = pair.split(":");
      if (slug && value) {
        used.set(slug, (used.get(slug) ?? new Set()).add(value.trim()));
      }
    }
  }
  return used;
}

function spaceChoices(sessions: Session[], allRooms: string): Option[] {
  const rooms = new Map<
    string,
    { venue: string; venueName: string; name: string; order: OrderStep[] }
  >();
  for (const session of sessions) {
    const key = sessionAttributes(session)["data-space"];
    if (key && !rooms.has(key)) {
      rooms.set(key, {
        venue: sessionAttributes(session)["data-venue"] ?? "",
        venueName: sessionAttributes(session)["data-venue-name"] ?? "",
        name: sessionAttributes(session)["data-space-name"] || key,
        order: parseOrder(sessionAttributes(session)["data-space-order"] ?? ""),
      });
    }
  }
  const sorted = [...rooms].sort(
    ([leftKey, left], [rightKey, right]) =>
      compareOrder(left.order, right.order) || Number(leftKey) - Number(rightKey),
  );
  const options: Option[] = [];
  let currentVenue: string | undefined;
  for (const [key, { venue, venueName, name }] of sorted) {
    if (!venue) {
      currentVenue = undefined;
    } else if (currentVenue !== venue) {
      currentVenue = venue;
      options.push({ value: `${VENUE_PREFIX}${venue}`, label: `${venueName} — ${allRooms}` });
    }
    options.push({ value: key, label: venueName ? `${venueName} — ${name}` : name });
  }
  return options;
}

const byLabel = (left: Option, right: Option) => left.label.localeCompare(right.label);
const byValue = (left: Option, right: Option) => left.value.localeCompare(right.value);

/** The options Django's session-filters.ts builds from the rendered cards. */
export function choicesOf(sessions: Session[], tagFields: TagField[], allRooms: string): Choices {
  const minAges = new Set(
    sessions.map((session) => Number(sessionAttributes(session)["data-min-age"]) || 0),
  );
  const used = usedTags(sessions);
  const named = (slug: string) =>
    [...(used.get(slug) ?? [])].map((value) => ({ value, label: value })).sort(byLabel);
  return {
    spaces: spaceChoices(sessions, allRooms),
    roomCount: distinct(sessions, "data-space").size,
    ages: [...minAges]
      .filter((age) => age > 0)
      .sort((left, right) => left - right)
      .map((age) => ({ value: String(age), label: `${age}+` })),
    ageCount: minAges.size,
    days: asOptions(distinct(sessions, "data-day", "data-day-label")).sort(byValue),
    hours: asOptions(distinct(sessions, "data-hour")).sort(byValue),
    tracks: named("__track"),
    categories: named("__category"),
    hosts: asOptions(distinct(sessions, "data-host")).sort(byLabel),
    tags: Object.fromEntries(
      tagFields.map((field) => [
        field.slug,
        field.options
          .filter((option) => used.get(field.slug)?.has(option))
          .map((option) => ({ value: option, label: option })),
      ]),
    ),
  };
}

export const STATUSES = [
  "available",
  "full",
  "in-progress",
  "unavailable",
  "ended",
  "my-enrolled",
  "my-waiting",
  "my-bookmarked",
] as const;

/** A value naming no option is no value, as a select drops it. */
export function sanitize(filters: Filters, choices: Choices): Filters {
  const known = (options: Option[]) => new Set(options.map((option) => option.value));
  const one = (value: string, options: Option[]) => (known(options).has(value) ? value : "");
  const many = (values: string[], options: Option[]) => {
    const allowed = known(options);
    return values.filter((value) => allowed.has(value));
  };
  const tags = Object.fromEntries(
    Object.entries(filters.tags).filter(([slug, value]) =>
      (choices.tags[slug] ?? []).some((option) => option.value === value),
    ),
  );
  return {
    ...filters,
    status: (STATUSES as readonly string[]).includes(filters.status) ? filters.status : "",
    space: many(filters.space, choices.spaces),
    ageMin: one(filters.ageMin, choices.ages),
    day: one(filters.day, choices.days),
    hour: one(filters.hour, choices.hours),
    track: many(filters.track, choices.tracks),
    category: many(filters.category, choices.categories),
    host: many(filters.host, choices.hosts),
    tags,
  };
}

const escapeRegExp = (value: string) => value.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

function tagMatcher(slug: string, value: string) {
  const tag = escapeRegExp(value);
  const category = new RegExp(`(?:^|;)${escapeRegExp(slug)}:${tag}(?:;|$)`, "i");
  const fallback = new RegExp(String.raw`\b${tag}\b`, "i");
  return (data: Record<string, string>) =>
    category.test(data["data-tag-categories"] ?? "") || fallback.test(data["data-tags"] ?? "");
}

const STATUS_FLAGS: Record<string, string> = {
  "my-enrolled": "data-user-enrolled",
  "my-waiting": "data-user-waiting",
  "my-bookmarked": "data-bookmarked",
};

const minAge = (data: Record<string, string>) => Number(data["data-min-age"]) || 0;

function matchesSpace(data: Record<string, string>, value: string): boolean {
  return value.startsWith(VENUE_PREFIX)
    ? data["data-venue"] === value.slice(VENUE_PREFIX.length)
    : data["data-space"] === value;
}

function matchesStatus(data: Record<string, string>, value: string): boolean {
  const flag = STATUS_FLAGS[value];
  return flag === undefined ? data["data-status"] === value : data[flag] === "true";
}

function choiceMatcher(filters: Filters) {
  const age = parseAge(filters.age);
  const tracks = filters.track.map((value) => tagMatcher("__track", value));
  const categories = filters.category.map((value) => tagMatcher("__category", value));
  const tags = Object.entries(filters.tags)
    .filter(([, value]) => value !== "")
    .map(([slug, value]) => tagMatcher(slug, value));
  const any = <T>(values: T[], match: (value: T) => boolean) =>
    values.length === 0 || values.some(match);
  return (session: Session) => {
    const data = sessionAttributes(session);
    return [
      !filters.enrollment || data["data-takes-enrollment"] === "true",
      !filters.hideEnded || !(session.ended || "data-ended" in data),
      filters.status === "" || matchesStatus(data, filters.status),
      any(filters.space, (value) => matchesSpace(data, value)),
      age === null || minAge(data) <= age,
      filters.ageMin === "" || minAge(data) >= Number(filters.ageMin),
      filters.day === "" || data["data-day"] === filters.day,
      filters.hour === "" || data["data-hour"] === filters.hour,
      any(tracks, (match) => match(data)),
      any(categories, (match) => match(data)),
      tags.every((match) => match(data)),
      any(filters.host, (value) => data["data-host"] === value),
    ].every(Boolean);
  };
}

const haystacks = new WeakMap<Session, string>();

const haystackOf = (session: Session) => {
  const known = haystacks.get(session);
  if (known !== undefined) {
    return known;
  }
  const data = sessionAttributes(session);
  const tags = (data["data-tags"] ?? "").replaceAll(",", " ");
  const haystack = normalizeText(
    `${data["data-title"] ?? ""} ${data["data-host"] ?? ""} ${session.description} ${tags}`,
  );
  haystacks.set(session, haystack);
  return haystack;
};

// Keep the grid and its track layout stable when a keystroke leaves the same sessions visible.
// The schedule array owns just its last result, never a history of search terms.
const lastVisible = new WeakMap<Session[], Set<number>>();

/** The ids of the sessions every filter and every typed word lets through. */
/** `endedSince`: sessions the page's clock has seen end since it was served (schedule-now.ts). */
export function visibleSessions(
  sessions: Session[],
  filters: Filters,
  endedSince: ReadonlySet<number> = new Set(),
): Set<number> {
  const matchesChoices = choiceMatcher(filters);
  const tokens = normalizeText(filters.q).split(/\s+/).filter(Boolean);
  const visible = new Set(
    sessions
      .filter(
        (session) =>
          matchesChoices(session) &&
          !(filters.hideEnded && endedSince.has(session.id)) &&
          tokens.every((token) => haystackOf(session).includes(token)),
      )
      .map((session) => session.id),
  );
  const previous = lastVisible.get(sessions);
  if (previous?.size === visible.size && [...visible].every((id) => previous.has(id))) {
    return previous;
  }
  lastVisible.set(sessions, visible);
  return visible;
}

export type Chip = { key: string; label: string; clear: (filters: Filters) => Filters };

type Labels = {
  enrollment: string;
  hideEnded: string;
  age: string;
  status: (value: string) => string;
};

/** One chip per active value, in Django's panel order. */
export function chipsOf(filters: Filters, choices: Choices, labels: Labels): Chip[] {
  const named = (options: Option[], value: string) =>
    options.find((option) => option.value === value)?.label ?? value;
  const without = (key: (typeof MULTIPLE)[number], value: string) => (current: Filters) => ({
    ...current,
    [key]: current[key].filter((candidate) => candidate !== value),
  });
  const each = (key: (typeof MULTIPLE)[number], options: Option[]): Chip[] =>
    filters[key].map((value) => ({
      key: `${key}:${value}`,
      label: named(options, value),
      clear: without(key, value),
    }));
  const single = (key: "status" | "ageMin" | "day" | "hour", label: string): Chip[] =>
    filters[key] === ""
      ? []
      : [{ key, label, clear: (current: Filters) => ({ ...current, [key]: "" }) }];
  const flags: Chip[] = [
    ...(filters.enrollment
      ? [
          {
            key: "enrollment",
            label: labels.enrollment,
            clear: (current: Filters) => ({ ...current, enrollment: false }),
          },
        ]
      : []),
    ...(filters.hideEnded
      ? [
          {
            key: "hide-ended",
            label: labels.hideEnded,
            clear: (current: Filters) => ({ ...current, hideEnded: false }),
          },
        ]
      : []),
  ];
  const age: Chip[] =
    parseAge(filters.age) === null
      ? []
      : [
          {
            key: "age",
            label: `${labels.age} ${filters.age}`.trim(),
            clear: (current: Filters) => ({ ...current, age: "" }),
          },
        ];
  const tags: Chip[] = Object.entries(filters.tags)
    .filter(([, value]) => value !== "")
    .map(([slug, value]) => ({
      key: `tag-${slug}`,
      label: value,
      clear: (current: Filters) => ({ ...current, tags: { ...current.tags, [slug]: "" } }),
    }));
  return [
    ...flags,
    ...single("status", labels.status(filters.status)),
    ...each("space", choices.spaces),
    ...age,
    ...single("ageMin", named(choices.ages, filters.ageMin)),
    ...single("day", named(choices.days, filters.day)),
    ...single("hour", filters.hour),
    ...each("track", choices.tracks),
    ...each("category", choices.categories),
    ...tags,
    ...each("host", choices.hosts),
  ];
}
