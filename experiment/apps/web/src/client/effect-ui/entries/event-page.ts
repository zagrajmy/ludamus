import { Effect, Layer } from "effect";
import { HtmlHydrate } from "effect/ui/html";

import { ScheduleIsland } from "../pages/event-page/schedule-island.js";
import { hydrateIsland, shellIslands } from "../shell/hydrate.js";

import "../../../styles/index.css";

const eventPageIslands = Layer.mergeAll(
  shellIslands,
  hydrateIsland("event-calendar", (container, state) =>
    Layer.unwrap(
      Effect.tryPromise({
        catch: (error) => error,
        try: async () => await import("../pages/event-page/calendar-menu.js"),
      }).pipe(
        Effect.map(({ CalendarMenu }) =>
          HtmlHydrate.hydrate(
            CalendarMenu,
            HtmlHydrate.decodeProps(CalendarMenu, state),
            container,
            state
          )
        )
      )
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
