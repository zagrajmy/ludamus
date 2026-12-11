import type { Html } from "effect/ui/html";

import type { LandingFlags } from "../../../landing/flags.js";

export const conventionCards = <M>(model: LandingFlags, h: Html.H<M>) =>
  h.div
    .class("grid grid-cols-3 max-[52rem]:grid-cols-1 gap-4 max-w-[58rem]")
    .children(
      model.conventions.map((convention) =>
        h.a
          .class(
            "relative aspect-[2.7/1] overflow-hidden rounded-2xl border border-border bg-bg-secondary flex items-end p-4 no-underline"
          )
          .attr(
            "href",
            `https://${convention.domain}/event/${convention.eventSlug}/`
          )
          .attr("target", "_blank")
          .attr("rel", "noopener")
          .children(
            h.img
              .class("absolute inset-0 w-full h-full object-cover")
              .attr("src", convention.coverUrl)
              .attr("alt", "")
              .attr("width", "800")
              .attr("height", "400")
              .attr("loading", "lazy"),
            h.span
              .class(
                "absolute inset-0 bg-gradient-to-t from-black/75 via-black/30 to-black/5"
              )
              .attr("aria-hidden", "true"),
            " ",
            h.span
              .class(
                "relative text-white font-bold text-[1.05rem] leading-tight"
              )
              .children(convention.name)
          )
      )
    );
