import { describe, expect, it } from "@effect/vitest";
import { DateTime, Schema } from "effect";
import * as Arbitrary from "effect/Arbitrary";

import { formatDate, formatInstant } from "../src/dates.js";

const YEAR_ONE = -62_135_596_800_000;

const YEAR_TEN_THOUSAND = 253_402_300_800_000;

const FORMATS = [
  "c T",
  "D j M Y, H:i:s.u",
  "l, j E",
  "N j, Y, P",
  "DATETIME_FORMAT",
  "U e I O Z",
  "G:i A a f g h",
  "W w z t L o y n",
];

const Case = Schema.Struct({
  epochMillis: Schema.Int.check(
    Schema.isBetween({ maximum: YEAR_TEN_THOUSAND + 1e9, minimum: YEAR_ONE })
  ),
  format: Schema.Literals(FORMATS),
  locale: Schema.Literals(["en", "pl"]),
  nearDstChange: Schema.Int.check(
    Schema.isBetween({ maximum: 240, minimum: -240 })
  ),
});

const DST_CHANGE = DateTime.toEpochMillis(
  DateTime.makeUnsafe("2026-10-25T01:00:00Z")
);

describe("formatInstant", () => {
  it.prop(
    "formats an instant exactly as formatDate formats its ISO string",
    { drawn: Arbitrary.schema(Case) },
    ({ drawn }) => {
      for (const epochMillis of [
        drawn.epochMillis,
        DST_CHANGE + drawn.nearDstChange * 60_007,
      ]) {
        const at = DateTime.makeUnsafe(epochMillis);

        expect(
          formatInstant({ at, format: drawn.format, locale: drawn.locale })
        ).toBe(
          formatDate({
            format: drawn.format,
            locale: drawn.locale,
            value: DateTime.formatIso(at),
          })
        );
      }
    }
  );
});
