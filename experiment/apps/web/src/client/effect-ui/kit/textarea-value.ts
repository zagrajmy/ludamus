import { Effect, Schema } from "effect";
import { Component, Mount } from "effect/ui";

export const RestoreTextareaValue = Mount.make(
  "RestoreTextareaValue",
  { args: { value: Schema.String } },
  (node: HTMLTextAreaElement, { value }) =>
    Effect.sync(() => {
      if (node.value === "" && value !== "") {
        node.value = value;
      }
    }).pipe(Effect.as(Component.noop))
);
