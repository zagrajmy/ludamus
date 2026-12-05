import { Effect, Layer } from "effect";
import { HtmlHydrate } from "effect/ui/html";

import {
  FacilitatorFiltersForm,
  FacilitatorTools,
} from "../pages/panel-facilitators.js";
import { hydrateIsland, shellIslands } from "../shell/hydrate.js";
import { panelIslands } from "../shell/panel-hydrate.js";

import "../../../styles/index.css";

const filters = hydrateIsland("panel-filters", (container, state) =>
  HtmlHydrate.hydrate(
    FacilitatorFiltersForm,
    HtmlHydrate.decodeProps(FacilitatorFiltersForm, state),
    container,
    state
  )
);

const tools = hydrateIsland("panel-tools", (container, state) =>
  HtmlHydrate.hydrate(
    FacilitatorTools,
    HtmlHydrate.decodeProps(FacilitatorTools, state),
    container,
    state
  )
);

Layer.launch(Layer.mergeAll(shellIslands, panelIslands, filters, tools)).pipe(
  Effect.runFork
);
