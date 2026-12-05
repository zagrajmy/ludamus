import type { HtmlBuilder } from "foldkit/html";

import { chairs, tableTop, wordmark } from "./brand-marks.js";
import { cx } from "./cx.js";

const markPaths = <Message>(h: HtmlBuilder<Message>) => [
  h.path([h.Class("bm-t"), h.D(tableTop), h.Fill("#f85a3c")]),
  ...chairs.map((d, index) =>
    h.path([h.Class(`bm-c bm-c${index + 1}`), h.D(d)])
  ),
  ...chairs.map((d, index) =>
    h.path([h.Class(`bm-s bm-s${index + 1}`), h.D(d), h.Fill("currentColor")])
  ),
];

export const logoMark = <Message>(
  extraClass: string,
  h: HtmlBuilder<Message>
) =>
  h.svg(
    [
      h.ViewBox("0 0 120 120"),
      h.Fill("none"),
      h.AriaHidden(true),
      h.Class(extraClass),
    ],
    markPaths(h)
  );

export const logoLockup = <Message>(
  options: Readonly<{ extraClass: string; mono?: boolean }>,
  h: HtmlBuilder<Message>
) =>
  h.svg(
    [
      h.ViewBox("0 0 258 76"),
      h.Fill("none"),
      h.Role("img"),
      h.Class(
        cx("logo-lockup", options.mono === true && "mono", options.extraClass)
      ),
    ],
    [
      h.title([], ["zagrajmy"]),
      h.g([h.Class("lockup-icon")], markPaths(h)),
      ...wordmark.map(([x, d]) =>
        h.path([
          h.Transform(`translate(${x} 52) scale(0.044000 -0.044000)`),
          h.D(d),
          h.Fill("currentColor"),
        ])
      ),
    ]
  );
