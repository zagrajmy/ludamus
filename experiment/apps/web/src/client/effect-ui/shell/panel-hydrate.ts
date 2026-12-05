import { Layer } from "effect";
import { HtmlHydrate } from "effect/ui/html";

import { hydrateIsland } from "./hydrate.js";
import { PanelOpener } from "./panel-opener.js";
import { PanelSidebar } from "./panel-sidebar.js";

export const panelIslands = Layer.mergeAll(
  hydrateIsland("panel-sidebar", (container, state) =>
    HtmlHydrate.hydrate(
      PanelSidebar,
      HtmlHydrate.decodeProps(PanelSidebar, state),
      container,
      state
    )
  ),
  hydrateIsland("panel-opener", (container, state) =>
    HtmlHydrate.hydrate(
      PanelOpener,
      HtmlHydrate.decodeProps(PanelOpener, state),
      container,
      state
    )
  )
);
