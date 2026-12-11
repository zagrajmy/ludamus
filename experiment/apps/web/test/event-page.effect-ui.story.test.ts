import { describe, expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { Component } from "effect/ui";
import { Story } from "effect/ui/testing";

import {
  CloseDialog,
  Focus,
  Project,
  PushQuery,
  ReadClock,
  ReplaceQuery,
  SettleComboboxFocus,
  SwapSchedule,
} from "../src/client/effect-ui/pages/event-page/island-commands.js";
import { ScheduleIslandMessage } from "../src/client/effect-ui/pages/event-page/island-model.js";
import { scheduleIslandProps } from "../src/client/effect-ui/pages/event-page/page.js";
import {
  PreloadDialog,
  ScheduleIsland,
} from "../src/client/effect-ui/pages/event-page/schedule-island.js";
import { ScheduleLayout } from "../src/client/event-page/flags.js";
import { eventPageFlags } from "./event-page.fixtures.js";

const cards = scheduleIslandProps(eventPageFlags());

const compact = scheduleIslandProps(
  eventPageFlags({
    layout: ScheduleLayout.cases.Compact.make({
      days: [],
      rooms: { columns: [], days: [], rows: [] },
    }),
  })
);

const started = (props: typeof cards) =>
  Effect.map(Story.make(ScheduleIsland, props), (steps) =>
    steps
      .resolve(ReadClock, ScheduleIslandMessage.ReadClock({ now: props.now }))
      .resolve(PreloadDialog, Component.noop)
      .resolve(ReplaceQuery, Component.noop)
      .resolve(
        Project,
        ScheduleIslandMessage.Projected({ visibleCount: props.visibleCount })
      )
  );

describe("schedule island filters mirror into the address bar", () => {
  it.effect(
    "typing a search replaces the query string and re-projects the schedule",
    () =>
      Effect.gen(function* typedSearch() {
        const steps = yield* started(cards);

        steps
          .send(ScheduleIslandMessage.ChangedSearch({ value: "lab" }))
          .check((current) => {
            expect(current.model.filters.q).toBe("lab");
          })
          .expectExact(ReplaceQuery, Project)
          .resolve(ReplaceQuery, Component.noop)
          .resolve(
            Project,
            ScheduleIslandMessage.Projected({ visibleCount: 1 })
          );
      })
  );

  it.effect(
    "the URL echo of a trailing-space search does not trim the box while typing",
    () =>
      Effect.gen(function* trailingSpace() {
        const steps = yield* started(cards);

        steps
          .given((model) => ({
            ...model,
            filters: { ...model.filters, q: "lab " },
          }))
          .send(ScheduleIslandMessage.ChangedUrl({ search: "?q=lab" }))
          .check((current) => {
            expect(current.model.filters.q).toBe("lab ");
          })
          .expectNone();
      })
  );

  it.effect("an age outside 0-99 is dropped rather than applied", () =>
    Effect.gen(function* ageOutOfRange() {
      const steps = yield* started(cards);

      steps
        .send(ScheduleIslandMessage.ChangedAge({ value: "120" }))
        .check((current) => {
          expect(current.model.filters.age).toBe("");
        })
        .resolve(ReplaceQuery, Component.noop)
        .resolve(Project, ScheduleIslandMessage.Projected({ visibleCount: 2 }));
    })
  );
});

describe("schedule island host combobox", () => {
  it.effect(
    "Enter commits the only match without arrowing to it, and keeps the list open",
    () =>
      Effect.gen(function* enterCommits() {
        const steps = yield* started(cards);

        steps
          .send(
            ScheduleIslandMessage.TypedCombobox({ id: "host", value: "chen" })
          )
          .send(
            ScheduleIslandMessage.PressedComboboxKey({
              id: "host",
              key: "Enter",
            })
          )
          .check((current) => {
            expect(current.model.filters.host).toEqual(["Priya Chen"]);
            expect(Option.isSome(current.model.combobox)).toBe(true);
          })
          .expectHas(SettleComboboxFocus)
          .resolve(ReplaceQuery, Component.noop)
          .resolve(SettleComboboxFocus, Component.noop)
          .resolve(
            Project,
            ScheduleIslandMessage.Projected({ visibleCount: 1 })
          );
      })
  );

  it.effect("Escape with the list shut closes the panel, not the pick", () =>
    Effect.gen(function* escapeClosesPanel() {
      const steps = yield* started(cards);

      steps
        .given((model) => ({
          ...model,
          filters: { ...model.filters, host: ["Priya Chen"] },
          isPanelOpen: true,
        }))
        .send(
          ScheduleIslandMessage.PressedComboboxKey({
            id: "host",
            key: "Escape",
          })
        )
        .check((current) => {
          expect(current.model.isPanelOpen).toBe(false);
          expect(current.model.filters.host).toEqual(["Priya Chen"]);
        })
        .resolve(Focus, Component.noop);
    })
  );
});

describe("schedule island session dialog", () => {
  it.effect("closing drops only the session param", () =>
    Effect.gen(function* closing() {
      const steps = yield* started(cards);

      steps
        .given((model) => ({ ...model, openSession: Option.some(1) }))
        .send(ScheduleIslandMessage.ClosedSessionDialog())
        .check((current) => {
          expect(Option.isNone(current.model.openSession)).toBe(true);
        })
        .expectExact(CloseDialog, ReplaceQuery)
        .resolve(CloseDialog, Component.noop)
        .resolve(ReplaceQuery, Component.noop);
    })
  );
});

describe("schedule island view switch", () => {
  it.effect(
    "the rooms tab pushes ?view=rooms and swaps the compact schedule",
    () =>
      Effect.gen(function* roomsTab() {
        const steps = yield* started(compact);

        steps
          .send(ScheduleIslandMessage.SwitchedView({ view: "rooms" }))
          .check((current) => {
            expect(current.model.isSwapping).toBe(true);
          })
          .expectExact(PushQuery, SwapSchedule)
          .resolve(PushQuery, Component.noop)
          .resolve(
            SwapSchedule,
            ScheduleIslandMessage.SwappedSchedule({ ok: true, view: "rooms" })
          )
          .resolve(
            Project,
            ScheduleIslandMessage.Projected({ visibleCount: 2 })
          )
          .check((current) => {
            expect(current.model.view).toBe("rooms");
          });
      })
  );

  it.effect("a card-grid event has one layout and ignores the switch", () =>
    Effect.gen(function* cardGrid() {
      const steps = yield* started(cards);

      steps
        .send(ScheduleIslandMessage.SwitchedView({ view: "rooms" }))
        .check((current) => {
          expect(current.model.view).toBe("list");
        })
        .expectNone();
    })
  );
});
