import { Effect, Schema } from "effect";
import { Component, Mount } from "effect/ui";
import type { Html } from "effect/ui/html";

const markerOf = (slot: string) => `data-raw-html="${slot}"`;

export const RawHtml = <M>(
  h: Html.H<M>,
  options: Readonly<{
    attrs?: Readonly<Record<string, string>>;
    className: string;
    slot: string;
  }>
) =>
  h.div
    .class(options.className)
    .attrs(options.attrs ?? {})
    .attr("data-raw-html", options.slot);

export const WriteRawHtml = Mount.make(
  "WriteRawHtml",
  { args: { html: Schema.String } },
  (node: HTMLElement, { html }) =>
    Effect.sync(() => {
      if (node.innerHTML !== html && node.childNodes.length === 0) {
        node.innerHTML = html;
      }

      return Component.noop;
    })
);

const escapeRegExp = (value: string) =>
  value.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);

export const spliceRawHtml = (
  html: string,
  fragments: ReadonlyMap<string, string>
) => {
  let markup = html;

  for (const [slot, fragment] of fragments) {
    markup = markup.replace(
      new RegExp(
        `(<div[^>]*${escapeRegExp(markerOf(slot))}[^>]*>)(</div>)`,
        "u"
      ),
      (_match, open: string, close: string) => `${open}${fragment}${close}`
    );
  }

  return markup;
};
