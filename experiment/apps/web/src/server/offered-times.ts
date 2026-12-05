import type { SessionAvailabilityPart, TimeSlot } from "@zagrajmy/core";
import {
  EVENT_TIME_ZONE,
  inReadingOrder,
  partOffer,
  slotOffer,
} from "@zagrajmy/core/availability";
import type { DayPart, OfferedTime } from "@zagrajmy/core/availability";
import { formatDate } from "@zagrajmy/i18n";
import type { Locale } from "@zagrajmy/i18n";
import { DateTime, Predicate } from "effect";

import type { Translator } from "../ui/i18n.js";

const clockOf = (options: {
  readonly at: TimeSlot["startTime"];
  readonly locale: Locale;
}) =>
  formatDate({
    format: "H:i",
    locale: options.locale,
    value: DateTime.formatIso(options.at),
  });

export const dayLabel = (options: {
  readonly day: string;
  readonly locale: Locale;
  readonly format: string;
}) =>
  formatDate({
    format: options.format,
    locale: options.locale,
    value: `${options.day}T12:00:00`,
  });

export const partName = (part: DayPart, translator: Translator) =>
  ({
    afternoon: translator.t("afternoon"),
    evening: translator.t("evening"),
    morning: translator.t("morning"),
    night: translator.t("night"),
  })[part];

export const partChip = (part: DayPart, translator: Translator) =>
  ({
    afternoon: translator.t("Afternoon"),
    evening: translator.t("Evening"),
    morning: translator.t("Morning"),
    night: translator.t("Night"),
  })[part];

export const offeredName = (options: {
  readonly entry: OfferedTime;
  readonly translator: Translator;
}) => {
  const { offer } = options.entry;
  const { locale } = options.translator;

  return Predicate.isTagged(offer, "Part")
    ? partName(offer.part, options.translator)
    : `${clockOf({ at: offer.slot.startTime, locale })}–${clockOf({ at: offer.slot.endTime, locale })}`;
};

export const offeredChip = (options: {
  readonly entry: OfferedTime;
  readonly translator: Translator;
}) =>
  Predicate.isTagged(options.entry.offer, "Part")
    ? partChip(options.entry.offer.part, options.translator)
    : offeredName(options);

export const offeredOf = (options: {
  readonly parts: readonly (typeof SessionAvailabilityPart.Type)[];
  readonly slots: readonly TimeSlot[];
}): readonly OfferedTime[] =>
  inReadingOrder({
    entries: [
      ...options.parts.map(partOffer),
      ...options.slots.map((slot) =>
        slotOffer({ slot, timeZone: EVENT_TIME_ZONE })
      ),
    ],
    timeZone: EVENT_TIME_ZONE,
  });
