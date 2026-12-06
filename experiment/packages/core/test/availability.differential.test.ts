import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";

import {
  offeredPartsByDay,
  partWindow,
  programmeDay,
} from "../src/availability.js";
import availabilityCases from "./fixtures/differential/availability.json" with { type: "json" };
import { iso, replay } from "./support/differential.js";

describe("differential: pacts.availability", () => {
  it("programme days and the parts an event reaches match Python's zoneinfo", () => {
    const mismatches = replay({
      cases: availabilityCases.cases,
      input: Schema.Struct({
        end: Schema.DateTimeUtcFromString,
        start: Schema.DateTimeUtcFromString,
        timeZone: Schema.String,
      }),
      run: ({ start, end, timeZone }) => ({
        days: offeredPartsByDay({ end, start, timeZone }).map(
          ([day, parts]) => ({
            day,
            parts: parts.map((part) => {
              const window = partWindow({ day, part, timeZone });

              return {
                end: iso(window.end),
                part,
                start: iso(window.start),
              };
            }),
          })
        ),
        programmeDay: programmeDay({ instant: start, timeZone }),
      }),
    });

    expect(availabilityCases.cases.length).toBeGreaterThan(200);
    expect(mismatches.slice(0, 3)).toEqual([]);
  });
});
