import type { Crumb } from "../../generated/Crumb";
import type { Day } from "../../generated/Day";
import type { EnrollFooterState } from "../../generated/EnrollFooterState";
import type { Face } from "../../generated/Face";
import type { Pill } from "../../generated/Pill";
import type { Roster } from "../../generated/Roster";
import type { Session } from "../../generated/Session";
import type { TagField } from "../../generated/TagField";
import type { Tile } from "../../generated/Tile";

export type { Crumb, Day, EnrollFooterState, Face, Pill, Roster, Session, TagField, Tile };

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
export function slotsOf(
  placed: Placed[],
): { hour: number; label: string; date: string; items: Placed[] }[] {
  const slots: { hour: number; label: string; date: string; items: Placed[] }[] = [];
  for (const item of placed) {
    const last = slots.at(-1);
    if (last?.hour === item.tile.hour) {
      last.items.push(item);
    } else {
      slots.push({
        hour: item.tile.hour,
        label: item.tile.hourLabel,
        date: item.tile.hourDate,
        items: [item],
      });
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

/** The viewer, or a companion of theirs, holds a seat here (Django's `user_enrolled`). */
export const viewerEnrolled = (session: Session) => session.data["data-user-enrolled"] === "true";

/** Django's `_ENROLLED_TONE`: the tint of an agenda row or a room tile the viewer is in. */
export const enrolledTone = (session: Session) =>
  viewerEnrolled(session) ? " bg-coral-50/60 dark:bg-coral-950/40" : "";
