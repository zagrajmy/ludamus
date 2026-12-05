import { describe, expect, it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";

import { seatsAsTyped } from "../src/proposal/seat-range.js";
import { between } from "./support/arbitraries.js";

const DASHES = ["-", "–", "—", "−"];

describe("seatsAsTyped", () => {
  it.prop(
    "reads a typed range as its larger bound, whichever dash the keyboard gave",
    {
      high: Arbitrary.schema(between(1, 500)),
      low: Arbitrary.schema(between(1, 500)),
      pick: Arbitrary.schema(between(0, DASHES.length - 1)),
    },
    ({ high, low, pick }) => {
      const dash = DASHES[pick] ?? "-";

      expect(seatsAsTyped(`${low} ${dash} ${high}`)).toBe(
        String(Math.max(low, high))
      );
      expect(seatsAsTyped(` ${low}${dash}${high} `)).toBe(
        String(Math.max(low, high))
      );
    }
  );

  it.prop(
    "leaves a plain number as it was typed",
    { seats: Arbitrary.schema(between(0, 5000)) },
    ({ seats }) => {
      expect(seatsAsTyped(String(seats))).toBe(String(seats));
    }
  );

  it("leaves what is not a range for the number check to refuse", () => {
    for (const typed of ["", "abc", "3-", "-6", "3-6-9", "1.5-3", "3 6"]) {
      expect(seatsAsTyped(typed)).toBe(typed);
    }
  });
});
