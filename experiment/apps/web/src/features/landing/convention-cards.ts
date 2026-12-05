import type { HtmlBuilder } from "foldkit/html";

import type { LandingMessage } from "../../client/landing/message.js";
import type { LandingModel } from "../../client/landing/model.js";

type H = HtmlBuilder<LandingMessage>;

export const conventionCards = (model: LandingModel, h: H) =>
  h.div(
    [h.Class("grid grid-cols-3 max-[52rem]:grid-cols-1 gap-4 max-w-[58rem]")],
    model.conventions.map((convention) =>
      h.a(
        [
          h.Class(
            "relative aspect-[2.7/1] overflow-hidden rounded-2xl border border-border bg-bg-secondary flex items-end p-4 no-underline"
          ),
          h.Href(`https://${convention.domain}/event/${convention.eventSlug}/`),
          h.Target("_blank"),
          h.Rel("noopener"),
        ],
        [
          h.img([
            h.Class("absolute inset-0 w-full h-full object-cover"),
            h.Src(convention.coverUrl),
            h.Alt(""),
            h.Width("800"),
            h.Height("400"),
            h.Loading("lazy"),
          ]),
          h.span(
            [
              h.Class(
                "absolute inset-0 bg-gradient-to-t from-black/75 via-black/30 to-black/5"
              ),
              h.AriaHidden(true),
            ],
            []
          ),
          " ",
          h.span(
            [
              h.Class(
                "relative text-white font-bold text-[1.05rem] leading-tight"
              ),
            ],
            ["{{ convention.name }}"]
          ),
        ]
      )
    )
  );
