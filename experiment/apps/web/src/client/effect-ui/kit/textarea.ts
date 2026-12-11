import { Effect, Schema } from "effect";
import { Component, Mount } from "effect/ui";
import type { Html } from "effect/ui/html";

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

export const Textarea = <M>(h: Html.H<M>, value: string) =>
  h.textarea.value(value).onMount(RestoreTextareaValue({ value }));
