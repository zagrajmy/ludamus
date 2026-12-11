import { Effect, Layer } from "effect";
import { HtmlHydrate } from "effect/ui/html";

import { EventsFeed } from "../pages/events-feed.js";
import { hydrateIsland, shellIslands } from "../shell/hydrate.js";

import "../../../styles/index.css";

const page = hydrateIsland("page", (container, state) =>
  HtmlHydrate.hydrate(
    EventsFeed,
    HtmlHydrate.decodeProps(EventsFeed, state),
    container,
    state
  )
);

Layer.launch(Layer.merge(shellIslands, page)).pipe(Effect.runFork);
