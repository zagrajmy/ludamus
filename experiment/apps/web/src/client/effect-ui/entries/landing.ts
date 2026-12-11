import { Effect, Layer } from "effect";
import { HtmlHydrate } from "effect/ui/html";

import { Landing } from "../pages/landing/behaviour.js";
import { hydrateIsland, shellIslands } from "../shell/hydrate.js";

import "../../../styles/index.css";

const page = hydrateIsland("page", (container, state) =>
  HtmlHydrate.hydrate(
    Landing,
    HtmlHydrate.decodeProps(Landing, state),
    container,
    state
  )
);

Layer.launch(Layer.merge(shellIslands, page)).pipe(Effect.runFork);
