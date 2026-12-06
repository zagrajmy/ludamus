import { Effect, Layer } from "effect";
import { HtmlHydrate } from "effect/ui/html";

import { CalendarMenu } from "../pages/event-page/calendar-menu.js";
import { ScheduleIsland } from "../pages/event-page/schedule-island.js";
import { hydrateIsland, shellIslands } from "../shell/hydrate.js";

import "../../../styles/index.css";

const eventPageIslands = Layer.mergeAll(
  shellIslands,
  hydrateIsland("event-calendar", (container, state) =>
    HtmlHydrate.hydrate(
      CalendarMenu,
      HtmlHydrate.decodeProps(CalendarMenu, state),
      container,
      state
    )
  ),
  hydrateIsland("event-schedule", (container, state) =>
    HtmlHydrate.hydrate(
      ScheduleIsland,
      HtmlHydrate.decodeProps(ScheduleIsland, state),
      container,
      state
    )
  )
);

Layer.launch(eventPageIslands).pipe(Effect.runFork);
