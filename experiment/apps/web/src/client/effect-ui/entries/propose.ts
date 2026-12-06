import { Effect, Layer } from "effect";
import { HtmlHydrate } from "effect/ui/html";

import { ProposeWizard } from "../pages/propose.js";
import { hydrateIsland, shellIslands } from "../shell/hydrate.js";

import "../../../styles/index.css";

const wizard = hydrateIsland("wizard", (container, state) =>
  HtmlHydrate.hydrate(
    ProposeWizard,
    HtmlHydrate.decodeProps(ProposeWizard, state),
    container,
    state
  )
);

Layer.launch(Layer.merge(shellIslands, wizard)).pipe(Effect.runFork);
