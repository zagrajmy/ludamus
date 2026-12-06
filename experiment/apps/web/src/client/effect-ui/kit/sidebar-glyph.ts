import type { Html } from "effect/ui/html";

export const SidebarGlyph = <M>(h: Html.H<M>, iconClass: string) =>
  h.span.class("block rotate-180").children(
    h.svg
      .attrs({
        "aria-hidden": "true",
        fill: "none",
        height: "24",
        stroke: "currentColor",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "2",
        viewBox: "0 0 24 24",
        width: "24",
        xmlns: "http://www.w3.org/2000/svg",
      })
      .class(iconClass)
      .children(
        h.path.attrs({ d: "M0 0h24v24H0z", fill: "none", stroke: "none" }),
        h.path.attrs({
          d: "M4 6a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2l0 -12",
        }),
        h.path.attrs({ d: "M15 4l0 16" })
      )
  );
