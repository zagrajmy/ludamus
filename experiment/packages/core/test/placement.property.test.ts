import { describe, expect, it } from "@effect/vitest";
import { DateTime, Option } from "effect";
import * as Arbitrary from "effect/Arbitrary";

import {
  busyBySpace,
  heldBetween,
  initialStart,
  instantOfWallClock,
  placementEnd,
  placementMinutes,
  resolveEventToggle,
  wallClockOf,
  widenedDates,
} from "../src/placement.js";
import { at, between } from "./support/arbitraries.js";

const WARSAW = "Europe/Warsaw";

const pad = (value: number) => String(value).padStart(2, "0");

const instantAt = (iso: string) => DateTime.makeUnsafe(iso);

const event = {
  endTime: at(600),
  publicationTime: at(-60),
  startTime: at(0),
};

describe("placement", () => {
  it.prop(
    "a wall clock typed into the form reads back as the same wall clock",
    {
      day: Arbitrary.schema(between(1, 28)),
      hour: Arbitrary.schema(between(3, 23)),
      minute: Arbitrary.schema(between(0, 59)),
      month: Arbitrary.schema(between(1, 12)),
    },
    ({ day, hour, minute, month }) => {
      const wall = `2026-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}`;

      const instant = instantOfWallClock({ timeZone: WARSAW, wall });

      expect(Option.isSome(instant)).toBe(true);
      expect(
        instant.pipe(
          Option.map((found) =>
            wallClockOf({ instant: found, timeZone: WARSAW })
          )
        )
      ).toStrictEqual(Option.some(wall));
    }
  );

  it("reads a summer wall clock as Warsaw's UTC+2 and refuses what is not a wall clock", () => {
    expect(
      Option.map(
        instantOfWallClock({ timeZone: WARSAW, wall: "2026-07-01T10:30" }),
        (found) => DateTime.formatIso(found)
      )
    ).toStrictEqual(Option.some("2026-07-01T08:30:00.000Z"));

    for (const wall of [
      "",
      "2026-07-01",
      "2026-07-01 10:30",
      "2026-13-40T99:99",
    ]) {
      expect(instantOfWallClock({ timeZone: WARSAW, wall })).toStrictEqual(
        Option.none()
      );
    }
  });

  it.prop(
    "a placement runs for the session's length, and a session with none runs an hour",
    { minutes: Arbitrary.schema(between(1, 600)) },
    ({ minutes }) => {
      expect(
        DateTime.toEpochMillis(placementEnd({ minutes, start: at(0) })) -
          DateTime.toEpochMillis(at(0))
      ).toBe(minutes * 60_000);
    }
  );

  it("takes its length from the ISO duration and falls back to an hour", () => {
    expect(placementMinutes("PT1H30M")).toBe(90);
    expect(placementMinutes("PT45M")).toBe(45);
    expect(placementMinutes("")).toBe(60);
    expect(placementMinutes("nonsense")).toBe(60);
  });

  it("lets the event's own setting win over the sphere's default", () => {
    expect(
      resolveEventToggle({ eventOverride: null, sphereDefault: true })
    ).toBe(true);
    expect(
      resolveEventToggle({ eventOverride: false, sphereDefault: true })
    ).toBe(false);
    expect(
      resolveEventToggle({ eventOverride: true, sphereDefault: false })
    ).toBe(true);
  });

  it.prop(
    "widens the event only on the side a placement overshoots",
    {
      endShift: Arbitrary.schema(between(-300, 300)),
      startShift: Arbitrary.schema(between(-30, 300)),
    },
    ({ endShift, startShift }) => {
      const start = at(startShift);
      const end = at(600 + endShift);
      const widened = widenedDates({ end, event, start });

      expect(widened.kind).toBe("widened");

      if (widened.kind === "widened") {
        expect(widened.startTime !== null).toBe(startShift < 0);
        expect(widened.endTime !== null).toBe(endShift > 0);
      }
    }
  );

  it("refuses to start the event before it is published", () => {
    expect(widenedDates({ end: at(30), event, start: at(-61) })).toStrictEqual({
      kind: "before-publication",
    });
  });

  it("opens on the first offered time, but never before the event opens that day", () => {
    const eventStart = DateTime.makeUnsafe("2026-10-09T08:00:00Z");

    const morning = {
      day: "2026-10-09",
      offer: { _tag: "Part" as const, part: "morning" as const },
    };

    expect(
      initialStart({ eventStart, offered: [morning], timeZone: WARSAW })
    ).toStrictEqual(eventStart);

    expect(
      initialStart({ eventStart, offered: [], timeZone: WARSAW })
    ).toStrictEqual(eventStart);

    const nextDay = { ...morning, day: "2026-10-10" };

    expect(
      DateTime.formatIso(
        initialStart({ eventStart, offered: [nextDay], timeZone: WARSAW })
      )
    ).toBe("2026-10-10T04:00:00.000Z");
  });

  it("lists each room's busy hours by its wall clock, earliest first, for the rooms asked about", () => {
    expect(
      busyBySpace({
        items: [
          {
            endTime: instantAt("2026-10-09T14:00:00Z"),
            spaceId: 2,
            startTime: instantAt("2026-10-09T12:00:00Z"),
          },
          {
            endTime: instantAt("2026-10-09T10:00:00Z"),
            spaceId: 2,
            startTime: instantAt("2026-10-09T08:00:00Z"),
          },
          {
            endTime: instantAt("2026-10-09T10:00:00Z"),
            spaceId: 9,
            startTime: instantAt("2026-10-09T08:00:00Z"),
          },
          {
            endTime: instantAt("2026-10-09T10:00:00Z"),
            spaceId: null,
            startTime: instantAt("2026-10-09T08:00:00Z"),
          },
        ],
        spaceIds: [2, 3],
        timeZone: WARSAW,
      })
    ).toStrictEqual({
      "2": [
        { end: "2026-10-09T12:00", start: "2026-10-09T10:00" },
        { end: "2026-10-09T16:00", start: "2026-10-09T14:00" },
      ],
      "3": [],
    });
  });

  it("marks a room held when another session overlaps the span the new one would take", () => {
    const windows = [{ end: "2026-10-09T12:00", start: "2026-10-09T10:00" }];

    const held = (start: string) =>
      heldBetween({ minutes: 60, start, windows });

    expect(held("2026-10-09T09:30")).toBe(true);
    expect(held("2026-10-09T11:59")).toBe(true);
    expect(held("2026-10-09T09:00")).toBe(false);
    expect(held("2026-10-09T12:00")).toBe(false);
    expect(held("")).toBe(false);
    expect(held("nonsense")).toBe(false);
  });
});
