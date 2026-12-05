import { DateTime, Predicate, Schema } from "effect";

import { TimeSlot } from "./time-slot.js";
import {
  CivilDate,
  PROGRAMME_DAYS,
  addDays,
  dateOf,
  localize,
  opening,
} from "./timeslots/day-turnover.js";

export const EVENT_TIME_ZONE = "Europe/Warsaw";

const MAX_PROGRAMME_DAYS = 400;

export const DayPart = Schema.Literals([
  "morning",
  "afternoon",
  "evening",
  "night",
]);

export type DayPart = typeof DayPart.Type;

export const DAY_PARTS: readonly DayPart[] = [
  "morning",
  "afternoon",
  "evening",
  "night",
];

const DAY_PART_HOURS: Readonly<
  Record<DayPart, Readonly<{ closes: number; opens: number }>>
> = {
  afternoon: { closes: 18, opens: 12 },
  evening: { closes: 24, opens: 18 },
  morning: { closes: 12, opens: 6 },
  night: { closes: 30, opens: 24 },
};

export const OfferedPart = Schema.TaggedStruct("Part", { part: DayPart });

export const OfferedSlot = Schema.TaggedStruct("Slot", { slot: TimeSlot });

export const OfferedTime = Schema.Struct({
  day: CivilDate,
  offer: Schema.Union([OfferedPart, OfferedSlot]),
});

export type OfferedTime = typeof OfferedTime.Type;

export type OfferWindow = Readonly<{
  end: DateTime.Utc;
  start: DateTime.Utc;
}>;

const zoneOf = (timeZone: string) => DateTime.zoneMakeNamedUnsafe(timeZone);

export const programmeDay = (options: {
  readonly instant: DateTime.Utc;
  readonly timeZone: string;
}): CivilDate =>
  dateOf({
    local: localize({
      instant: options.instant,
      timeZone: zoneOf(options.timeZone),
    }),
    turnover: PROGRAMME_DAYS,
  });

export const partWindow = (options: {
  readonly day: CivilDate;
  readonly part: DayPart;
  readonly timeZone: string;
}): OfferWindow => {
  const hours = DAY_PART_HOURS[options.part];
  const timeZone = zoneOf(options.timeZone);

  return {
    end: opening({
      day: options.day,
      timeZone,
      turnover: { hour: hours.closes },
    }).instant,
    start: opening({
      day: options.day,
      timeZone,
      turnover: { hour: hours.opens },
    }).instant,
  };
};

const overlaps = (first: OfferWindow, second: OfferWindow) =>
  DateTime.isLessThan(first.start, second.end) &&
  DateTime.isLessThan(second.start, first.end);

export const offeredPartsByDay = (options: {
  readonly start: DateTime.Utc;
  readonly end: DateTime.Utc;
  readonly timeZone: string;
}): readonly (readonly [CivilDate, readonly DayPart[]])[] => {
  if (!DateTime.isLessThan(options.start, options.end)) {
    return [];
  }

  const { timeZone } = options;
  const first = programmeDay({ instant: options.start, timeZone });
  const last = programmeDay({ instant: options.end, timeZone });
  const days: (readonly [CivilDate, readonly DayPart[]])[] = [];

  for (
    let day = first;
    day <= last && days.length < MAX_PROGRAMME_DAYS;
    day = addDays(day, 1)
  ) {
    const parts = DAY_PARTS.filter((part) =>
      overlaps(options, partWindow({ day, part, timeZone }))
    );

    if (parts.length > 0) {
      days.push([day, parts]);
    }
  }

  return days;
};

export const slotOffer = (options: {
  readonly slot: TimeSlot;
  readonly timeZone: string;
}): OfferedTime => ({
  day: programmeDay({
    instant: options.slot.startTime,
    timeZone: options.timeZone,
  }),
  offer: OfferedSlot.make({ slot: options.slot }),
});

export const partOffer = (options: {
  readonly day: CivilDate;
  readonly part: DayPart;
}): OfferedTime => ({
  day: options.day,
  offer: OfferedPart.make({ part: options.part }),
});

export const offeredWindow = (options: {
  readonly entry: OfferedTime;
  readonly timeZone: string;
}): OfferWindow => {
  const { offer } = options.entry;

  return Predicate.isTagged(offer, "Slot")
    ? { end: offer.slot.endTime, start: offer.slot.startTime }
    : partWindow({
        day: options.entry.day,
        part: offer.part,
        timeZone: options.timeZone,
      });
};

export const inReadingOrder = (options: {
  readonly entries: readonly OfferedTime[];
  readonly timeZone: string;
}): readonly OfferedTime[] => {
  const opens = (entry: OfferedTime) =>
    DateTime.toEpochMillis(
      offeredWindow({ entry, timeZone: options.timeZone }).start
    );

  return options.entries.toSorted((left, right) => opens(left) - opens(right));
};

export const offeredTimes = (options: {
  readonly start: DateTime.Utc;
  readonly end: DateTime.Utc;
  readonly slots: readonly TimeSlot[];
  readonly timeZone: string;
}): readonly OfferedTime[] => {
  const { timeZone } = options;

  if (options.slots.length > 0) {
    return inReadingOrder({
      entries: options.slots.map((slot) => slotOffer({ slot, timeZone })),
      timeZone,
    });
  }

  return offeredPartsByDay(options).flatMap(([day, parts]) =>
    parts.map((part) => partOffer({ day, part }))
  );
};

export const availabilityValue = (entry: OfferedTime): string =>
  Predicate.isTagged(entry.offer, "Slot")
    ? `slot:${entry.offer.slot.id}`
    : `${entry.day}:${entry.offer.part}`;

export const pickOffered = (options: {
  readonly raws: readonly string[];
  readonly offered: readonly OfferedTime[];
}): readonly OfferedTime[] => {
  const picked = new Set(options.raws);

  return options.offered.filter((entry) =>
    picked.has(availabilityValue(entry))
  );
};

export const groupByDay = (
  entries: readonly OfferedTime[]
): readonly (readonly [CivilDate, readonly OfferedTime[]])[] => {
  const grouped = new Map<CivilDate, OfferedTime[]>();

  for (const entry of entries) {
    grouped.set(entry.day, [...(grouped.get(entry.day) ?? []), entry]);
  }

  return [...grouped.entries()].toSorted(([left], [right]) =>
    left < right ? -1 : 1
  );
};
