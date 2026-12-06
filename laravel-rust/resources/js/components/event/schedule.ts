// The event page's session data as the Rust handler serves it, and the
// day and slot grouping the layouts share. Filtering is in filtering.ts.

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
  /** The `data-*` attributes only the server knows; `sessionAttributes` adds the rest. */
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
  folded: boolean;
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
  footer: EnrollFooterState | null;
};

/** The signed-in viewer's way in or out of a session, read with the roster. */
export type EnrollFooterState = {
  status: "confirmed" | "waiting" | "offered" | null;
  available: boolean;
  full: boolean;
  ended: boolean;
  viewerId: number;
  viewer: Face;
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

const attributesBySession = new WeakMap<Session, Record<string, string>>();

/**
 * Django's `session_data_attrs`: the `data-*` contract the schedule's filters, sorting and tests
 * read off every session. The server sends what only it knows (the times with their offset, the
 * day, the venue and room ids, the viewer's marks); the rest restates fields the card carries.
 */
export function sessionAttributes(session: Session): Record<string, string> {
  const known = attributesBySession.get(session);
  if (known !== undefined) {
    return known;
  }
  const categories = [
    ...session.tags.map((tag) => `${tag.slug}:${tag.value}`),
    ...session.tracks.map((track) => `__track:${track}`),
    ...(session.category === "" ? [] : [`__category:${session.category}`]),
  ];
  const attributes: Record<string, string> = {
    ...session.data,
    "data-title": session.title.toLowerCase(),
    "data-session-id": String(session.id),
    "data-host": session.host,
    "data-tags": session.tags.map((tag) => tag.value).join(","),
    "data-tag-categories": categories.join(";"),
    "data-status": session.status,
    "data-takes-enrollment": String(session.takesEnrollment),
    "data-min-age": String(session.minAge),
    "data-venue-name": session.venueName,
    "data-space-name": session.room,
    "data-space-order": session.roomOrder[2],
    "data-session-end": session.data["data-end"] ?? "",
    "data-day-label": session.whenLabel,
    "data-hour": session.startLabel,
  };
  attributesBySession.set(session, attributes);
  return attributes;
}
