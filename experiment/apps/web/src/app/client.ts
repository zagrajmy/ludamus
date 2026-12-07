import { Cause, Effect, Layer, Option, Schema } from "effect";

import { loaded, shellIslands } from "../client/effect-ui/shell/hydrate.js";
import type { Hydrator } from "./island.js";

import "../styles/index.css";

type IslandModule = Readonly<{ islands: Readonly<Record<string, Hydrator>> }>;

const modules = import.meta.glob<IslandModule>("./*.island.ts");

const IslandState = Schema.fromJsonString(
  Schema.Record(Schema.String, Schema.Unknown)
);

const keyedIsland = (script: HTMLScriptElement) =>
  Effect.gen(function* hydrateKeyed() {
    const slot = script.dataset.islandState ?? "";
    const [from = "", name = ""] = slot.split("/");
    const container = document.querySelector(`[data-island="${slot}"]`);
    const load = modules[`./${from}.island.ts`];

    if (container === null || load === undefined) {
      return Layer.empty;
    }

    const { islands } = yield* loaded(load);

    const state = yield* Schema.decodeEffect(IslandState)(script.textContent);

    return Option.match(Option.fromNullishOr(islands[name]), {
      onNone: () => Layer.empty,
      onSome: (hydrate) => hydrate(container, state),
    });
  }).pipe(
    Layer.unwrap,
    Layer.catchCause((cause) =>
      Layer.effectDiscard(
        Effect.logError("Hydrating an island failed", Cause.pretty(cause))
      )
    )
  );

const panelChrome = Layer.unwrap(
  Effect.sync(() =>
    document.querySelector('[data-island="panel-sidebar"]') === null
      ? Layer.empty
      : Layer.unwrap(
          loaded(
            () => import("../client/effect-ui/shell/panel-hydrate.js")
          ).pipe(Effect.map(({ panelIslands }) => panelIslands))
        )
  )
);

Layer.launch(
  Layer.mergeAll(
    shellIslands,
    panelChrome,
    ...Array.from(
      document.querySelectorAll<HTMLScriptElement>("script[data-island-state]"),
      keyedIsland
    )
  )
).pipe(Effect.runFork);
