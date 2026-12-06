import { describe, expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import {
  Project,
  ReadClock,
  ReplaceQuery,
  ShowDialog,
} from "../src/client/effect-ui/pages/event-page/island-commands.js";
import { ScheduleIslandMessage } from "../src/client/effect-ui/pages/event-page/island-model.js";
import { scheduleIslandProps } from "../src/client/effect-ui/pages/event-page/page.js";
import { ScheduleIsland } from "../src/client/effect-ui/pages/event-page/schedule-island.js";
import {
  EffectUiPage,
  renderEffectUiDocument,
} from "../src/server/effect-ui/render.js";
import type { EffectUiAssets } from "../src/server/effect-ui/render.js";
import { dropIn, eventPageFlags, strategyLab } from "./event-page.fixtures.js";
import { shellFlags } from "./fixtures.js";

const entry = (name: string) => ({
  entryScript: `/assets/eui-${name}.js`,
  modulePreloads: [],
  stylesheets: [],
});

const assets: EffectUiAssets = {
  about: entry("about"),
  "event-page": entry("event-page"),
  "events-feed": entry("events-feed"),
  landing: entry("landing"),
  "panel-facilitators": entry("panel-facilitators"),
  propose: entry("propose"),
  static: entry("static"),
};

const dialog = Locator.attr("id", "session-dialog");

const noResults = Locator.attr("id", "filter-no-results");

const island = (props: ReturnType<typeof scheduleIslandProps>) =>
  Effect.map(HtmlScene.make(ScheduleIsland, props), (scene) =>
    scene
      .resolve(ReadClock, ScheduleIslandMessage.ReadClock({ now: props.now }))
      .resolve(ReplaceQuery, Component.noop)
      .resolve(
        Project,
        ScheduleIslandMessage.Projected({ visibleCount: props.visibleCount })
      )
  );

describe("event page document on effect/ui", () => {
  it.effect(
    "names the event, links every card to its details and ships the schedule island",
    () =>
      Effect.gen(function* staticPage() {
        const html = yield* renderEffectUiDocument({
          assets,
          page: EffectUiPage.EventPage({ flags: eventPageFlags() }),
          shell: shellFlags(),
        });

        expect(html).toContain("Spring Meet</h1>");
        expect(html).toContain('aria-label="Open details for Strategy Lab"');
        expect(html).toContain('href="?session=1"');
        expect(html).toMatch(
          /data-session-id="2"[^>]*data-takes-enrollment="false"|data-takes-enrollment="false"[^>]*data-session-id="2"/u
        );
        expect(html).toContain('data-island="event-schedule"');
        expect(html).not.toContain('aria-label="Schedule view"');
      })
  );
});

describe("schedule island on effect/ui", () => {
  it.effect(
    "a search that matches nothing shows the empty state, not an empty grid",
    () =>
      Effect.gen(function* noMatches() {
        const scene = yield* island(scheduleIslandProps(eventPageFlags()));

        scene
          .expect(noResults)
          .toHaveAttribute("hidden", "")
          .type(
            HtmlLocator.role("textbox", { name: "Search by name or text..." }),
            "zzzz"
          )
          .resolve(ReplaceQuery, Component.noop)
          .resolve(
            Project,
            ScheduleIslandMessage.Projected({ visibleCount: 0 })
          )
          .expect(noResults)
          .toHaveAttribute("hidden", false)
          .expect(
            Locator.inside(
              noResults,
              Locator.text("No sessions match your filters")
            )
          )
          .toExist();
      })
  );

  it.effect(
    "a session that takes no sign-up opens without tabs or a seat count",
    () =>
      Effect.gen(function* dropInDialog() {
        const props = scheduleIslandProps(
          eventPageFlags({ query: "?session=2" })
        );

        expect(props.openSession).toEqual(Option.some(dropIn));

        const scene = yield* island(props);

        scene
          .resolve(ShowDialog, Component.noop)
          .expect(
            Locator.inside(
              dialog,
              Locator.text("Story Circle", { exact: true })
            )
          )
          .toExist()
          .expect(Locator.inside(dialog, HtmlLocator.role("tablist")))
          .toBeAbsent()
          .expect(Locator.inside(dialog, Locator.attr("data-roster-limit")))
          .toBeAbsent();
      })
  );

  it.effect(
    "a session that takes sign-up puts its roster beside the host, not in a tab",
    () =>
      Effect.gen(function* rosterDialog() {
        const props = scheduleIslandProps(
          eventPageFlags({ query: "?session=1" })
        );

        expect(props.openSession).toEqual(Option.some(strategyLab));

        const scene = yield* island(props);

        scene
          .resolve(ShowDialog, Component.noop)
          .expect(Locator.inside(dialog, HtmlLocator.role("tab")))
          .toBeAbsent()
          .expect(
            Locator.inside(
              dialog,
              Locator.inside(
                Locator.tag("button"),
                Locator.text("Participants")
              )
            )
          )
          .toExist()
          .expect(Locator.inside(dialog, Locator.attr("data-roster-limit")))
          .toExist();
      })
  );
});
