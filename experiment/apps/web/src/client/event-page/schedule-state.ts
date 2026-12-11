import { Option, Predicate } from "effect";

import type { EventPageFlags, ScheduleView } from "./flags.js";

export const sessionParam = (search: string) => {
  const raw = new URLSearchParams(search).get("session") ?? "";

  return /^\d+$/u.test(raw) ? Option.some(Number(raw)) : Option.none<number>();
};

export const viewParam = (options: {
  readonly isCompact: boolean;
  readonly search: string;
}): ScheduleView =>
  options.isCompact &&
  new URLSearchParams(options.search).get("view") === "rooms"
    ? "rooms"
    : "list";

export const showsBookmarked = (flags: EventPageFlags) =>
  flags.signedIn && Predicate.isTagged(flags.layout, "Compact");

const scheduledIds = (flags: EventPageFlags) =>
  new Set(flags.sessions.map((session) => session.id));

export const openableSession = (flags: EventPageFlags, search: string) =>
  Option.filter(sessionParam(search), (id) => scheduledIds(flags).has(id));

export const finishedDays = (flags: EventPageFlags) => {
  if (Predicate.isTagged(flags.layout, "Cards")) {
    const { days } = flags.layout;

    if (days.length < 2) {
      return [];
    }

    const open = days.filter((day) =>
      day.slots.some((slot) =>
        slot.sessionIds.some((id) =>
          flags.sessions.some(
            (session) =>
              session.id === id &&
              Option.exists(
                session.timing,
                (timing) => timing.endsAt > flags.now
              )
          )
        )
      )
    );

    return open.length === 0
      ? []
      : days.filter((day) => !open.includes(day)).map((day) => day.day.date);
  }

  const { days } = flags.layout;

  if (days.length < 2 || days.every((day) => day.endsAt <= flags.now)) {
    return [];
  }

  return days
    .filter((day) => day.endsAt <= flags.now)
    .map((day) => day.day.date);
};
