import { Effect, Layer } from "effect";
import { HtmlHydrate } from "effect/ui/html";

import { hydrateIsland, loaded, shellIslands } from "../shell/hydrate.js";
import { panelIslands } from "../shell/panel-hydrate.js";

import "../../../styles/index.css";

const pageIslands = Layer.mergeAll(
  hydrateIsland("panel-filters", (container, state) =>
    Layer.unwrap(
      loaded(() => import("../pages/panel-facilitators.js")).pipe(
        Effect.map(({ FacilitatorFiltersForm }) =>
          HtmlHydrate.hydrate(
            FacilitatorFiltersForm,
            HtmlHydrate.decodeProps(FacilitatorFiltersForm, state),
            container,
            state
          )
        )
      )
    )
  ),
  hydrateIsland("proposal-filters", (container, state) =>
    Layer.unwrap(
      loaded(() => import("../pages/panel-proposals.js")).pipe(
        Effect.map(({ ProposalFiltersForm }) =>
          HtmlHydrate.hydrate(
            ProposalFiltersForm,
            HtmlHydrate.decodeProps(ProposalFiltersForm, state),
            container,
            state
          )
        )
      )
    )
  ),
  hydrateIsland("proposal-tools", (container, state) =>
    Layer.unwrap(
      loaded(() => import("../pages/panel-proposals.js")).pipe(
        Effect.map(({ ProposalTools }) =>
          HtmlHydrate.hydrate(
            ProposalTools,
            HtmlHydrate.decodeProps(ProposalTools, state),
            container,
            state
          )
        )
      )
    )
  ),
  hydrateIsland("proposal-track", (container, state) =>
    Layer.unwrap(
      loaded(() => import("../pages/panel-proposals.js")).pipe(
        Effect.map(({ ProposalTrackScope }) =>
          HtmlHydrate.hydrate(
            ProposalTrackScope,
            HtmlHydrate.decodeProps(ProposalTrackScope, state),
            container,
            state
          )
        )
      )
    )
  ),
  hydrateIsland("proposal-menu", (container, state) =>
    Layer.unwrap(
      loaded(() => import("../pages/panel-proposal-detail.js")).pipe(
        Effect.map(({ ProposalMenu }) =>
          HtmlHydrate.hydrate(
            ProposalMenu,
            HtmlHydrate.decodeProps(ProposalMenu, state),
            container,
            state
          )
        )
      )
    )
  ),
  hydrateIsland("timetable", (container, state) =>
    Layer.unwrap(
      loaded(() => import("../pages/panel-timetable.js")).pipe(
        Effect.map(({ TimetableBoard }) =>
          HtmlHydrate.hydrate(
            TimetableBoard,
            HtmlHydrate.decodeProps(TimetableBoard, state),
            container,
            state
          )
        )
      )
    )
  ),
  hydrateIsland("panel-confirm", (container, state) =>
    Layer.unwrap(
      loaded(() => import("../shell/panel-confirm.js")).pipe(
        Effect.map(({ PanelConfirm }) =>
          HtmlHydrate.hydrate(
            PanelConfirm,
            HtmlHydrate.decodeProps(PanelConfirm, state),
            container,
            state
          )
        )
      )
    )
  ),
  hydrateIsland("event-settings", (container, state) =>
    Layer.unwrap(
      loaded(() => import("../pages/panel-event-settings.js")).pipe(
        Effect.map(({ EventSettingsIsland }) =>
          HtmlHydrate.hydrate(
            EventSettingsIsland,
            HtmlHydrate.decodeProps(EventSettingsIsland, state),
            container,
            state
          )
        )
      )
    )
  ),
  hydrateIsland("proposal-settings", (container, state) =>
    Layer.unwrap(
      loaded(() => import("../pages/panel-proposal-settings.js")).pipe(
        Effect.map(({ ProposalSettingsIsland }) =>
          HtmlHydrate.hydrate(
            ProposalSettingsIsland,
            HtmlHydrate.decodeProps(ProposalSettingsIsland, state),
            container,
            state
          )
        )
      )
    )
  ),
  hydrateIsland("space-tree", (container, state) =>
    Layer.unwrap(
      loaded(() => import("../pages/panel-venues.js")).pipe(
        Effect.map(({ SpaceTreeIsland }) =>
          HtmlHydrate.hydrate(
            SpaceTreeIsland,
            HtmlHydrate.decodeProps(SpaceTreeIsland, state),
            container,
            state
          )
        )
      )
    )
  ),
  hydrateIsland("sphere-settings", (container, state) =>
    Layer.unwrap(
      loaded(() => import("../pages/panel-sphere-settings.js")).pipe(
        Effect.map(({ SphereSettingsIsland }) =>
          HtmlHydrate.hydrate(
            SphereSettingsIsland,
            HtmlHydrate.decodeProps(SphereSettingsIsland, state),
            container,
            state
          )
        )
      )
    )
  ),
  hydrateIsland("panel-form", (container, state) =>
    Layer.unwrap(
      loaded(() => import("../pages/panel-tracks.js")).pipe(
        Effect.map(({ TrackFormIsland }) =>
          HtmlHydrate.hydrate(
            TrackFormIsland,
            HtmlHydrate.decodeProps(TrackFormIsland, state),
            container,
            state
          )
        )
      )
    )
  ),
  hydrateIsland("facilitator-form", (container, state) =>
    Layer.unwrap(
      loaded(() => import("../pages/panel-facilitator-pages.js")).pipe(
        Effect.map(({ FacilitatorFormIsland }) =>
          HtmlHydrate.hydrate(
            FacilitatorFormIsland,
            HtmlHydrate.decodeProps(FacilitatorFormIsland, state),
            container,
            state
          )
        )
      )
    )
  ),
  hydrateIsland("proposal-form", (container, state) =>
    Layer.unwrap(
      loaded(() => import("../pages/panel-proposal-form.js")).pipe(
        Effect.map(({ ProposalFormIsland }) =>
          HtmlHydrate.hydrate(
            ProposalFormIsland,
            HtmlHydrate.decodeProps(ProposalFormIsland, state),
            container,
            state
          )
        )
      )
    )
  ),
  hydrateIsland("panel-tools", (container, state) =>
    Layer.unwrap(
      loaded(() => import("../pages/panel-facilitators.js")).pipe(
        Effect.map(({ FacilitatorTools }) =>
          HtmlHydrate.hydrate(
            FacilitatorTools,
            HtmlHydrate.decodeProps(FacilitatorTools, state),
            container,
            state
          )
        )
      )
    )
  )
);

Layer.launch(Layer.mergeAll(shellIslands, panelIslands, pageIslands)).pipe(
  Effect.runFork
);
