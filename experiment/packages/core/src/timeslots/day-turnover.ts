import { DateTime, Schema } from "effect";

export const PROGRAMME_DAY_STARTS_AT_HOUR = 6;

export interface DayTurnover {
  readonly hour: number;
}

export const MIDNIGHT: DayTurnover = { hour: 0 };

export const PROGRAMME_DAYS: DayTurnover = {
  hour: PROGRAMME_DAY_STARTS_AT_HOUR,
};

export const LocalDateTime = Schema.Struct({
  instant: Schema.DateTimeUtcFromString,
  wall: Schema.DateTimeUtcFromString,
});

export type LocalDateTime = typeof LocalDateTime.Type;

export const LocalWindow = Schema.Struct({
  end: LocalDateTime,
  start: LocalDateTime,
});

export type LocalWindow = typeof LocalWindow.Type;

export const CivilDate = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u)
);

export type CivilDate = typeof CivilDate.Type;

const DAY_MILLIS = 86_400_000;

const LOCALIZED_MEMO_LIMIT = 8192;

const localized = new Map<string, LocalDateTime>();

const localizeNow = (options: {
  readonly instant: DateTime.DateTime;
  readonly timeZone: DateTime.TimeZone;
}): LocalDateTime => {
  const zoned = DateTime.makeZonedUnsafe(options.instant, {
    timeZone: options.timeZone,
  });

  const parts = DateTime.toParts(zoned);

  return {
    instant: DateTime.toUtc(zoned),
    wall: DateTime.makeUnsafe({
      day: parts.day,
      hour: parts.hour,
      millisecond: parts.millisecond,
      minute: parts.minute,
      month: parts.month,
      second: parts.second,
      year: parts.year,
    }),
  };
};

export const localize = (options: {
  readonly instant: DateTime.DateTime;
  readonly timeZone: DateTime.TimeZone;
}): LocalDateTime => {
  const key = `${DateTime.zoneToString(options.timeZone)}@${DateTime.toEpochMillis(options.instant)}`;
  const known = localized.get(key);

  if (known !== undefined) {
    return known;
  }

  if (localized.size >= LOCALIZED_MEMO_LIMIT) {
    localized.clear();
  }

  const local = localizeNow(options);
  localized.set(key, local);

  return local;
};

export const dateOf = (options: {
  readonly turnover: DayTurnover;
  readonly local: LocalDateTime;
}): CivilDate =>
  DateTime.formatIsoDateUtc(
    DateTime.subtract(options.local.wall, { hours: options.turnover.hour })
  );

const civilParts = (day: CivilDate) => {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);

  return { day: date, month, year };
};

export const addDays = (day: CivilDate, days: number): CivilDate =>
  DateTime.formatIsoDateUtc(
    DateTime.add(DateTime.makeUnsafe(civilParts(day)), { days })
  );

const daysBetween = (first: CivilDate, last: CivilDate): number =>
  Math.round(
    (DateTime.toEpochMillis(DateTime.makeUnsafe(civilParts(last))) -
      DateTime.toEpochMillis(DateTime.makeUnsafe(civilParts(first)))) /
      DAY_MILLIS
  );

export const opening = (options: {
  readonly turnover: DayTurnover;
  readonly day: CivilDate;
  readonly timeZone: DateTime.TimeZone;
}): LocalDateTime => {
  const parts = { ...civilParts(options.day), hour: options.turnover.hour };

  return {
    instant: DateTime.toUtc(
      DateTime.makeZonedUnsafe(parts, {
        adjustForTimeZone: true,
        disambiguation: "compatible",
        timeZone: options.timeZone,
      })
    ),
    wall: DateTime.makeUnsafe(parts),
  };
};

const laterOf = (first: LocalDateTime, second: LocalDateTime): LocalDateTime =>
  DateTime.isGreaterThan(second.instant, first.instant) ? second : first;

const earlierOf = (
  first: LocalDateTime,
  second: LocalDateTime
): LocalDateTime =>
  DateTime.isLessThan(second.instant, first.instant) ? second : first;

export const turnoverWindows = (options: {
  readonly turnover: DayTurnover;
  readonly start: DateTime.DateTime;
  readonly end: DateTime.DateTime;
  readonly timeZone: DateTime.TimeZone;
}): readonly LocalWindow[] => {
  const { turnover, timeZone } = options;
  const localStart = localize({ instant: options.start, timeZone });
  const localEnd = localize({ instant: options.end, timeZone });
  const firstDate = dateOf({ local: localStart, turnover });
  const lastDate = dateOf({ local: localEnd, turnover });

  if (firstDate === lastDate) {
    return DateTime.isLessThan(localStart.instant, localEnd.instant)
      ? [{ end: localEnd, start: localStart }]
      : [];
  }

  const windows: LocalWindow[] = [];
  const span = daysBetween(firstDate, lastDate);

  for (let offset = 0; offset <= span; offset += 1) {
    const day = addDays(firstDate, offset);
    const start = laterOf(localStart, opening({ day, timeZone, turnover }));

    const end = earlierOf(
      localEnd,
      opening({ day: addDays(day, 1), timeZone, turnover })
    );

    if (DateTime.isLessThan(start.instant, end.instant)) {
      windows.push({ end, start });
    }
  }

  return windows;
};

export const DayOfWindows = Schema.Struct({
  date: CivilDate,
  windows: Schema.Array(LocalWindow),
});

export type DayOfWindows = typeof DayOfWindows.Type;
