import { Effect, Layer } from "effect";
import { HtmlHydrate } from "effect/ui/html";

import { hydrateIsland, shellIslands } from "../shell/hydrate.js";

import "../../../styles/index.css";

const pageIslands = Layer.mergeAll(
  hydrateIsland("enroll-form", (container, state) =>
    Layer.unwrap(
      Effect.tryPromise({
        catch: (error) => error,
        try: async () => await import("../pages/enroll-page.js"),
      }).pipe(
        Effect.map(({ EnrollForm }) =>
          HtmlHydrate.hydrate(
            EnrollForm,
            HtmlHydrate.decodeProps(EnrollForm, state),
            container,
            state
          )
        )
      )
    )
  ),
  hydrateIsland("offer-actions", (container, state) =>
    Layer.unwrap(
      Effect.tryPromise({
        catch: (error) => error,
        try: async () => await import("../pages/offer-page.js"),
      }).pipe(
        Effect.map(({ OfferActions }) =>
          HtmlHydrate.hydrate(
            OfferActions,
            HtmlHydrate.decodeProps(OfferActions, state),
            container,
            state
          )
        )
      )
    )
  ),
  hydrateIsland("accept-form", (container, state) =>
    Layer.unwrap(
      Effect.tryPromise({
        catch: (error) => error,
        try: async () => await import("../pages/accept-page.js"),
      }).pipe(
        Effect.map(({ AcceptForm }) =>
          HtmlHydrate.hydrate(
            AcceptForm,
            HtmlHydrate.decodeProps(AcceptForm, state),
            container,
            state
          )
        )
      )
    )
  )
);

Layer.launch(Layer.mergeAll(shellIslands, pageIslands)).pipe(Effect.runFork);
