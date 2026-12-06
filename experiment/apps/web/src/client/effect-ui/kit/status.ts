import type { Html } from "effect/ui/html";

import { cx } from "../../../ui/cx.js";
import type { IconData } from "../../../ui/icon.js";
import { Icon } from "./icon.js";

export const StatusHero = <M>(
  h: Html.H<M>,
  options: Readonly<{
    errorCode?: string;
    heading: string;
    icon: IconData;
    iconColor: string;
    lead: string;
  }>
) => {
  const compact = options.errorCode !== undefined && options.errorCode !== "";

  return [
    h.div
      .class(cx("mb-6", compact && "flex items-center gap-4"))
      .children(
        h.div
          .class(
            "w-16 h-16 rounded-2xl flex items-center justify-center bg-white dark:bg-neutral-900"
          )
          .children(Icon(h, options.icon, cx("w-8 h-8", options.iconColor))),
        compact &&
          h.span
            .class("text-6xl font-bold text-foreground-muted")
            .children(options.errorCode)
      ),
    h.h1
      .class(
        cx(compact ? "text-2xl" : "text-3xl", "font-bold mb-3 text-foreground")
      )
      .children(options.heading),
    h.p
      .class(cx(compact ? "mb-2" : "text-lg mb-6", "text-foreground-muted"))
      .children(options.lead),
  ];
};
