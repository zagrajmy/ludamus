// The event page's session data as the Rust handler serves it, and the
// filtering Django's session-filters.ts does over the rendered cards, done
// over that data instead.

export type Crumb = { name: string; filter: string | null };

export type Pill = { value: string; icon: string };

export type Face = { name: string; url: string | null };

/** One session as it sits on one programme day, clipped to that day. */
export type Tile = {
  day: number;
  start: number;
  end: number;
  startLabel: string;
  endLabel: string;
  hour: number;
  hourLabel: string;
};

export type Availability =
  | "available"
  | "ended"
  | "full"
  | "in-progress"
  | "no-enrollment"
  | "unavailable";

export type Session = {
  data: Record<string, string>;
  id: number;
  title: string;
  host: string;
  hostAvatar: string | null;
  description: string;
  coverUrl: string | null;
  minAge: number;
  duration: string;
  room: string;
  path: string;
  crumbs: Crumb[];
  spaceId: number;
  venueId: number;
  venueName: string;
  roomOrder: [boolean, number, string];
  tracks: string[];
  category: string;
  tags: { slug: string; value: string }[];
  pills: Pill[];
  overflow: Pill[];
  start: number;
  end: number;
  startLabel: string;
  endLabel: string;
  whenLabel: string;
  status: Availability;
  availability: Availability;
  takesEnrollment: boolean;
  enrolled: number;
  waiting: number;
  limit: number;
  spotsLeft: number;
  scarce: boolean;
  ended: boolean;
  bookmarks: number;
  faces: Face[];
  tiles: Tile[];
};

export type Day = {
  key: string;
  start: number;
  name: string;
  date: string;
  abbreviation: string;
  label: string;
};

export type TagField = { slug: string; name: string; options: string[] };

export type Roster = {
  sessionId: number;
  descriptionHtml: string;
  fields: [string, string[]][];
  confirmed: Face[];
  waiting: Face[];
  reportUrl: string;
  loginUrl: string;
};

const NON_DECOMPOSING: Record<string, string> = {
  æ: "ae",
  đ: "d",
  ħ: "h",
  ı: "i",
  ł: "l",
  ø: "o",
  œ: "oe",
  ß: "ss",
};

/** Django's `normalizeText`: lowercase, the letters NFD cannot split mapped, marks stripped. */
export const normalizeText = (value: string) =>
  value
    .toLowerCase()
    .replaceAll(/[łøđħıœæß]/g, (letter) => NON_DECOMPOSING[letter] ?? letter)
    .normalize("NFD")
    .replaceAll(/[̀-ͯ]/g, "");

export type Filters = {
  q: string;
  enrollment: boolean;
  hideEnded: boolean;
  status: string;
  space: string;
  age: string;
  ageMin: string;
  day: string;
  hour: string;
  track: string;
  category: string;
  host: string;
  tags: Record<string, string>;
};

export const emptyFilters: Filters = {
  q: "",
  enrollment: false,
  hideEnded: false,
  status: "",
  space: "",
  age: "",
  ageMin: "",
  day: "",
  hour: "",
  track: "",
  category: "",
  host: "",
  tags: {},
};

/** Query parameter names as Django's filter mirror writes them. */
const PARAMS = {
  q: "q",
  status: "status",
  space: "space",
  age: "age",
  ageMin: "age-min",
  day: "day",
  hour: "hour",
  track: "track",
  category: "category",
  host: "host",
} as const;

const TAG_PREFIX = "tag-";

export function readFilters(search: string): Filters {
  const params = new URLSearchParams(search);
  const tags: Record<string, string> = {};
  for (const [name, value] of params) {
    if (name.startsWith(TAG_PREFIX) && value !== "") {
      tags[name.slice(TAG_PREFIX.length)] = value;
    }
  }
  const text = (key: keyof typeof PARAMS) => params.get(PARAMS[key]) ?? "";
  return {
    q: text("q"),
    enrollment: params.get("enrollment") === "1",
    hideEnded: params.get("hide-ended") === "1",
    status: text("status"),
    space: text("space"),
    age: text("age"),
    ageMin: text("ageMin"),
    day: text("day"),
    hour: text("hour"),
    track: text("track"),
    category: text("category"),
    host: text("host"),
    tags,
  };
}

/** Mirror the filters into the address bar, leaving every other parameter alone. */
export function writeFilters(filters: Filters) {
  const url = new URL(globalThis.location.href);
  const set = (name: string, value: string) => {
    if (value.trim() === "") {
      url.searchParams.delete(name);
    } else {
      url.searchParams.set(name, value);
    }
  };
  for (const key of Object.keys(PARAMS) as (keyof typeof PARAMS)[]) {
    set(PARAMS[key], filters[key]);
  }
  set("enrollment", filters.enrollment ? "1" : "");
  set("hide-ended", filters.hideEnded ? "1" : "");
  for (const name of Array.from(url.searchParams.keys())) {
    if (name.startsWith(TAG_PREFIX) && !(name.slice(TAG_PREFIX.length) in filters.tags)) {
      url.searchParams.delete(name);
    }
  }
  for (const [slug, value] of Object.entries(filters.tags)) {
    set(`${TAG_PREFIX}${slug}`, value);
  }
  if (url.href !== globalThis.location.href) {
    globalThis.history.replaceState(globalThis.history.state, "", url);
  }
}

export const activeFilterCount = (filters: Filters) =>
  [
    filters.enrollment,
    filters.hideEnded,
    filters.status,
    filters.space,
    filters.age,
    filters.ageMin,
    filters.day,
    filters.hour,
    filters.track,
    filters.category,
    filters.host,
    ...Object.values(filters.tags),
  ].filter(Boolean).length;

const VENUE_PREFIX = "venue:";

const matchesSpace = (session: Session, value: string) =>
  value.startsWith(VENUE_PREFIX)
    ? String(session.venueId) === value.slice(VENUE_PREFIX.length)
    : String(session.spaceId) === value;

const firstTile = (session: Session, days: Day[]) => {
  const tile = session.tiles[0];
  return { day: days[tile?.day ?? 0]?.key ?? "", hour: tile?.hourLabel ?? "" };
};

function matchesChoices(session: Session, filters: Filters, days: Day[]) {
  const { day, hour } = firstTile(session, days);
  const checks = [
    !filters.enrollment || session.takesEnrollment,
    !filters.hideEnded || !session.ended,
    filters.status === "" || session.status === filters.status,
    filters.space === "" || filters.space.split(",").some((value) => matchesSpace(session, value)),
    filters.age === "" || session.minAge <= Number(filters.age),
    filters.ageMin === "" || session.minAge >= Number(filters.ageMin),
    filters.day === "" || day === filters.day,
    filters.hour === "" || hour === filters.hour,
    filters.track === "" ||
      filters.track.split(",").some((track) => session.tracks.includes(track)),
    filters.category === "" || filters.category.split(",").includes(session.category),
    filters.host === "" || filters.host.split(",").includes(session.host),
  ];
  return checks.every(Boolean);
}

const matchesTags = (session: Session, filters: Filters) =>
  Object.entries(filters.tags).every(
    ([slug, value]) =>
      value === "" || session.tags.some((tag) => tag.slug === slug && tag.value === value),
  );

const haystacks = new WeakMap<Session, string>();

const haystackOf = (session: Session) => {
  const known = haystacks.get(session);
  if (known !== undefined) {
    return known;
  }
  const words = [session.title, session.host, session.description];
  const haystack = normalizeText([...words, ...session.tags.map((tag) => tag.value)].join(" "));
  haystacks.set(session, haystack);
  return haystack;
};

/** The ids of the sessions every filter and every typed word lets through. */
export function visibleSessions(sessions: Session[], filters: Filters, days: Day[]): Set<number> {
  const tokens = normalizeText(filters.q).split(/\s+/).filter(Boolean);
  return new Set(
    sessions
      .filter(
        (session) =>
          matchesChoices(session, filters, days) &&
          matchesTags(session, filters) &&
          tokens.every((token) => haystackOf(session).includes(token)),
      )
      .map((session) => session.id),
  );
}

export type Placed = { session: Session; tile: Tile };

/** Each programme day's pieces of sessions, in start order. */
export function placedByDay(sessions: Session[], days: Day[]): Placed[][] {
  const byDay: Placed[][] = days.map(() => []);
  for (const session of sessions) {
    for (const tile of session.tiles) {
      byDay[tile.day]?.push({ session, tile });
    }
  }
  for (const placed of byDay) {
    placed.sort(
      (left, right) => left.tile.start - right.tile.start || left.session.id - right.session.id,
    );
  }
  return byDay;
}

/** Consecutive pieces that share a start hour, as the ledger and card grid slot them. */
export function slotsOf(placed: Placed[]): { hour: number; label: string; items: Placed[] }[] {
  const slots: { hour: number; label: string; items: Placed[] }[] = [];
  for (const item of placed) {
    const last = slots.at(-1);
    if (last?.hour === item.tile.hour) {
      last.items.push(item);
    } else {
      slots.push({ hour: item.tile.hour, label: item.tile.hourLabel, items: [item] });
    }
  }
  return slots;
}

/** Django's room order: rooms before the roomless, then programme order, then the venue path. */
export function compareRooms(left: Session, right: Session) {
  const [leftSpaceless, leftOrder, leftPath] = left.roomOrder;
  const [rightSpaceless, rightOrder, rightPath] = right.roomOrder;
  if (leftSpaceless !== rightSpaceless) {
    return leftSpaceless ? 1 : -1;
  }
  if (leftOrder !== rightOrder) {
    return leftOrder - rightOrder;
  }
  const leftSteps = JSON.parse(leftPath || "[]") as [number, string, number][];
  const rightSteps = JSON.parse(rightPath || "[]") as [number, string, number][];
  for (let index = 0; index < Math.min(leftSteps.length, rightSteps.length); index += 1) {
    const [leftOrd, leftName, leftId] = leftSteps[index];
    const [rightOrd, rightName, rightId] = rightSteps[index];
    if (leftOrd !== rightOrd) {
      return leftOrd - rightOrd;
    }
    if (leftName !== rightName) {
      return leftName < rightName ? -1 : 1;
    }
    if (leftId !== rightId) {
      return leftId - rightId;
    }
  }
  return leftSteps.length - rightSteps.length;
}
