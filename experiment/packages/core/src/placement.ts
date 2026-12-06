import { DateTime, Option } from "effect";

import { offeredWindow } from "./availability.js";
import type { OfferedTime } from "./availability.js";
import {
  DEFAULT_DURATION_MINUTES,
  durationMinutes,
} from "./proposal/durations.js";
import { localize } from "./timeslots/day-turnover.js";

const WALL_CLOCK =
  /^(?<date>\d{4}-\d{2}-\d{2})T(?<hour>\d{2}):(?<minute>\d{2})$/u;

const MINUTE_MILLIS = 60_000;

const HOURS_PER_DAY = 24;

const MINUTES_PER_HOUR = 60;

export const placementMinutes = (duration: string): number =>
  durationMinutes(duration) || DEFAULT_DURATION_MINUTES;

export const resolveEventToggle = (options: {
  readonly eventOverride: boolean | null;
  readonly sphereDefault: boolean;
}): boolean => options.eventOverride ?? options.sphereDefault;

export const wallClockOf = (options: {
  readonly instant: DateTime.Utc;
  readonly timeZone: string;
}): string =>
  DateTime.formatIso(
    localize({
      instant: options.instant,
      timeZone: DateTime.zoneMakeNamedUnsafe(options.timeZone),
    }).wall
  ).slice(0, 16);

export const instantOfWallClock = (options: {
  readonly wall: string;
  readonly timeZone: string;
}): Option.Option<DateTime.Utc> => {
  const groups = WALL_CLOCK.exec(options.wall.trim())?.groups;

  if (groups === undefined) {
    return Option.none();
  }

  const [year = 0, month = 1, day = 1] = (groups.date ?? "")
    .split("-")
    .map(Number);

  const calendar = DateTime.makeUnsafe({ day, month, year });

  const isReal =
    DateTime.getPartUtc(calendar, "year") === year &&
    DateTime.getPartUtc(calendar, "month") === month &&
    DateTime.getPartUtc(calendar, "day") === day &&
    Number(groups.hour) < HOURS_PER_DAY &&
    Number(groups.minute) < MINUTES_PER_HOUR;

  if (!isReal) {
    return Option.none();
  }

  return Option.map(
    DateTime.makeZoned(
      {
        day,
        hour: Number(groups.hour),
        minute: Number(groups.minute),
        month,
        year,
      },
      {
        adjustForTimeZone: true,
        disambiguation: "compatible",
        timeZone: options.timeZone,
      }
    ),
    DateTime.toUtc
  );
};

export const placementEnd = (options: {
  readonly start: DateTime.Utc;
  readonly minutes: number;
}): DateTime.Utc =>
  DateTime.makeUnsafe(
    DateTime.toEpochMillis(options.start) + options.minutes * MINUTE_MILLIS
  );

export type WidenedDates =
  | Readonly<{
      kind: "widened";
      endTime: DateTime.Utc | null;
      startTime: DateTime.Utc | null;
    }>
  | Readonly<{ kind: "before-publication" }>;

export const widenedDates = (options: {
  readonly event: Readonly<{
    endTime: DateTime.Utc;
    publicationTime: DateTime.Utc | null;
    startTime: DateTime.Utc;
  }>;
  readonly start: DateTime.Utc;
  readonly end: DateTime.Utc;
}): WidenedDates => {
  const { event } = options;
  const earlier = DateTime.isLessThan(options.start, event.startTime);

  if (
    earlier &&
    event.publicationTime !== null &&
    DateTime.isLessThan(options.start, event.publicationTime)
  ) {
    return { kind: "before-publication" };
  }

  return {
    endTime: DateTime.isGreaterThan(options.end, event.endTime)
      ? options.end
      : null,
    kind: "widened",
    startTime: earlier ? options.start : null,
  };
};

export const initialStart = (options: {
  readonly eventStart: DateTime.Utc;
  readonly offered: readonly OfferedTime[];
  readonly timeZone: string;
}): DateTime.Utc => {
  const [first] = options.offered;

  if (first === undefined) {
    return options.eventStart;
  }

  const { start } = offeredWindow({
    entry: first,
    timeZone: options.timeZone,
  });

  const dayOf = (instant: DateTime.Utc) =>
    wallClockOf({ instant, timeZone: options.timeZone }).slice(0, 10);

  return dayOf(start) === dayOf(options.eventStart) &&
    DateTime.isLessThan(start, options.eventStart)
    ? options.eventStart
    : start;
};

export type BusyWindow = Readonly<{ end: string; start: string }>;

export const busyBySpace = (options: {
  readonly items: readonly Readonly<{
    endTime: DateTime.Utc;
    spaceId: number | null;
    startTime: DateTime.Utc;
  }>[];
  readonly spaceIds: readonly number[];
  readonly timeZone: string;
}): Readonly<Record<string, readonly BusyWindow[]>> =>
  Object.fromEntries(
    options.spaceIds
      .toSorted((left, right) => left - right)
      .map((id) => [
        String(id),
        options.items
          .filter((item) => item.spaceId === id)
          .toSorted(
            (left, right) =>
              DateTime.toEpochMillis(left.startTime) -
              DateTime.toEpochMillis(right.startTime)
          )
          .map((item) => ({
            end: wallClockOf({
              instant: item.endTime,
              timeZone: options.timeZone,
            }),
            start: wallClockOf({
              instant: item.startTime,
              timeZone: options.timeZone,
            }),
          })),
      ])
  );

export const heldBetween = (options: {
  readonly windows: readonly BusyWindow[];
  readonly start: string;
  readonly minutes: number;
}): boolean => {
  const from = options.start.slice(0, 16);
  const begin = DateTime.make(`${from}:00Z`);

  if (from === "" || Option.isNone(begin)) {
    return false;
  }

  const to = DateTime.formatIso(
    DateTime.add(begin.value, { minutes: options.minutes })
  ).slice(0, 16);

  return options.windows.some(
    (window) => window.start < to && window.end > from
  );
};
