import { Effect, Schema, Stream } from "effect";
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
  (node: HTMLElement, { html }, changes) => {
    let written = html;

    if (node.childNodes.length === 0) {
      node.innerHTML = html;
    }

    return Stream.runForEach(changes, ({ html: next }) =>
      Effect.sync(() => {
        if (next !== written) {
          written = next;
          node.innerHTML = next;
        }
      })
    ).pipe(Effect.as(Component.noop));
  }
);

const EMPTY_CLOSE = "></div>";

const isInsideDivTag = (html: string, at: number) =>
  html.lastIndexOf("<div", at) > html.lastIndexOf(">", at);

export const rawHtmlOffset = (html: string, slot: string) => {
  const marker = markerOf(slot);

  for (
    let at = html.indexOf(marker);
    at !== -1;
    at = html.indexOf(marker, at + marker.length)
  ) {
    const close = html.indexOf(">", at);

    if (isInsideDivTag(html, at) && html.startsWith(EMPTY_CLOSE, close)) {
      return close + 1;
    }
  }

  return -1;
};

const spliceOne = (options: {
  readonly fragment: string;
  readonly html: string;
  readonly slot: string;
}) => {
  const { fragment, html } = options;
  const at = rawHtmlOffset(html, options.slot);

  return at === -1 ? html : `${html.slice(0, at)}${fragment}${html.slice(at)}`;
};

export const spliceRawHtml = (
  html: string,
  fragments: ReadonlyMap<string, string>
) => {
  let markup = html;

  for (const [slot, fragment] of fragments) {
    markup = spliceOne({ fragment, html: markup, slot });
  }

  return markup;
};
