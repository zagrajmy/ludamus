import { Cause, Effect, Layer, Option, Schema } from "effect";
import { HtmlHydrate } from "effect/ui/html";

import { islandStateId } from "./islands.js";
import type { IslandName } from "./islands.js";
import { ThemeSwitcher } from "./theme-switcher.js";

const IslandState = Schema.fromJsonString(
  Schema.Record(Schema.String, Schema.Unknown)
);

const decodeIslandState = Schema.decodeUnknownEffect(IslandState);

const readIsland = (name: IslandName) =>
  Effect.gen(function* readIslandMarkup() {
    const container = Option.fromNullishOr(
      document.querySelector(`[data-island="${name}"]`)
    );

    const script = Option.fromNullishOr(
      document.querySelector(`#${islandStateId(name)}`)?.textContent
    );

    if (Option.isNone(container) || Option.isNone(script)) {
      return Option.none();
    }

    const state = yield* decodeIslandState(script.value);

    return Option.some({ container: container.value, state });
  });

export const hydrateIsland = <E, R>(
  name: IslandName,
  hydrate: (
    container: Element,
    state: typeof IslandState.Type
  ) => Layer.Layer<never, E, R>
) =>
  Layer.unwrap(
    readIsland(name).pipe(
      Effect.map(
        Option.match({
          onNone: () => Layer.empty,
          onSome: ({ container, state }) => hydrate(container, state),
        })
      )
    )
  ).pipe(
    Layer.catchCause((cause) =>
      Layer.effectDiscard(
        Effect.logError(
          `Hydrating the ${name} island failed`,
          Cause.pretty(cause)
        )
      )
    )
  );

export class IslandModuleUnavailable extends Schema.TaggedError<
  IslandModuleUnavailable,
  { readonly brand: unique symbol }
>()("IslandModuleUnavailable", { cause: Schema.Defect() }) {}

export const loaded = <A>(load: () => Promise<A>) =>
  Effect.tryPromise({
    catch: (cause) => new IslandModuleUnavailable({ cause }),
    try: load,
  });

export const shellIslands = Layer.mergeAll(
  hydrateIsland("viewer-menus", (container, state) =>
    Layer.unwrap(
      loaded(() => import("./viewer-menus.js")).pipe(
        Effect.map(({ ViewerMenus }) =>
          HtmlHydrate.hydrate(
            ViewerMenus,
            HtmlHydrate.decodeProps(ViewerMenus, state),
            container,
            state
          )
        )
      )
    )
  ),
  hydrateIsland("flashes", (container, state) =>
    Layer.unwrap(
      loaded(() => import("./flashes.js")).pipe(
        Effect.map(({ Flashes }) =>
          HtmlHydrate.hydrate(
            Flashes,
            HtmlHydrate.decodeProps(Flashes, state),
            container,
            state
          )
        )
      )
    )
  ),
  hydrateIsland("theme", (container, state) =>
    HtmlHydrate.hydrate(
      ThemeSwitcher,
      HtmlHydrate.decodeProps(ThemeSwitcher, state),
      container,
      state
    )
  ),
  hydrateIsland("consent", (container, state) =>
    Layer.unwrap(
      loaded(() => import("./consent-banner.js")).pipe(
        Effect.map(({ ConsentBanner }) =>
          HtmlHydrate.hydrate(
            ConsentBanner,
            HtmlHydrate.decodeProps(ConsentBanner, state),
            container,
            state
          )
        )
      )
    )
  )
);
