import type { Html } from "effect/ui/html";

import { chairs, tableTop, wordmark } from "../../../ui/brand-marks.js";

const markPaths = <M>(h: Html.H<M>) => [
  h.path.class("bm-t").attrs({ d: tableTop, fill: "#f85a3c" }),
  ...chairs.map((d, index) =>
    h.path.class(`bm-c bm-c${index + 1}`).attr("d", d)
  ),
  ...chairs.map((d, index) =>
    h.path.class(`bm-s bm-s${index + 1}`).attrs({ d, fill: "currentColor" })
  ),
];

export const LogoMark = <M>(h: Html.H<M>, extraClass: string) =>
  h.svg
    .attrs({ "aria-hidden": "true", fill: "none", viewBox: "0 0 120 120" })
    .class(extraClass)
    .children(markPaths(h));

export const LogoLockup = <M>(h: Html.H<M>, extraClass: string) =>
  h.svg
    .attrs({ fill: "none", role: "img", viewBox: "0 0 258 76" })
    .class("logo-lockup", extraClass)
    .children(
      h.el("title").children("zagrajmy"),
      h.g.class("lockup-icon").children(markPaths(h)),
      wordmark.map(([x, d]) =>
        h.path.attrs({
          d,
          fill: "currentColor",
          transform: `translate(${x} 52) scale(0.044000 -0.044000)`,
        })
      )
    );
