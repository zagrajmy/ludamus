import type { Html } from "effect/ui/html";

import { cx } from "../../../ui/cx.js";
import type { IconData } from "../../../ui/icon.js";

const viewBoxes: Readonly<Record<IconData["variant"], string>> = {
  micro: "0 0 16 16",
  mini: "0 0 20 20",
  outline: "0 0 24 24",
  solid: "0 0 24 24",
};

const sizes: Readonly<Record<IconData["variant"], string>> = {
  micro: "16",
  mini: "20",
  outline: "24",
  solid: "24",
};

export const Icon = <M>(h: Html.H<M>, data: IconData, extraClass?: string) => {
  const isOutline = data.variant === "outline";

  return h.svg
    .attrs({
      "aria-hidden": "true",
      fill: isOutline ? "none" : "currentColor",
      height: sizes[data.variant],
      stroke: isOutline ? "currentColor" : undefined,
      "stroke-width": isOutline ? "1.5" : undefined,
      viewBox: viewBoxes[data.variant],
      width: sizes[data.variant],
    })
    .class(cx("shrink-0 align-middle", extraClass))
    .children(
      data.paths.map((path) =>
        h.path.attrs({
          "clip-rule": path.clipRule,
          d: path.d,
          "fill-rule": path.fillRule,
          "stroke-linecap": isOutline ? "round" : undefined,
          "stroke-linejoin": isOutline ? "round" : undefined,
        })
      )
    );
};
