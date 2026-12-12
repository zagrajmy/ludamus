import type { Layer, Schema } from "effect";
import type { Renderer, View } from "effect/ui";
import { HtmlHydrate } from "effect/ui/html";

export type Hydrator = (
  container: Element,
  state: Renderer.State
) => Layer.Layer<never, Schema.SchemaError>;

export const hydrator =
  <Name extends string, Props, Model, Msg, Events, V extends View.Elements>(
    component: Parameters<
      typeof HtmlHydrate.hydrate<Name, Props, Model, Msg, Events, never, V>
    >[0]
  ): Hydrator =>
  (container, state) =>
    HtmlHydrate.hydrate(
      component,
      HtmlHydrate.decodeProps(component, state),
      container,
      state
    );
