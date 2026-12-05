import type { HtmlBuilder } from "foldkit/html";

import type { LandingMessage } from "../../client/landing/message.js";
import type { LandingModel } from "../../client/landing/model.js";
import type { PageContext } from "../page-context.js";
import { conventionCards } from "./convention-cards.js";

type H = HtmlBuilder<LandingMessage>;

export const orgProof = (model: LandingModel, context: PageContext, h: H) => {
  const { t, nc } = context.translator;

  return [
    h.section(
      [
        h.Class("pb-[4.5rem] group-has-[#aud-gracz:checked]/aud:hidden"),
        h.AriaLabelledBy("org-proof-heading"),
      ],
      [
        h.div(
          [h.Class("max-w-7xl mx-auto px-4 md:px-6 lg:px-8")],
          [
            h.h2(
              [
                h.Id("org-proof-heading"),
                h.Class(
                  "reveal text-[0.78rem] font-bold tracking-[0.11em] uppercase text-foreground-muted mb-3"
                ),
              ],
              [t("Events")]
            ),
            h.p(
              [
                h.Class(
                  "reveal text-[1.05rem] text-foreground-secondary max-w-[38rem] mb-5"
                ),
              ],
              [
                t(
                  "The programme and enrollment of these events run in Zagrajmy."
                ),
              ]
            ),
            h.div([h.Class("reveal mb-6")], [conventionCards(model, h)]),
            h.div(
              [h.Class("reveal flex flex-wrap gap-x-12 gap-y-4")],
              [
                h.p(
                  [h.Class("m-0")],
                  [
                    h.span(
                      [
                        h.Class(
                          "block text-[2.1rem] font-extrabold tracking-[-0.02em] leading-none tabular-nums"
                        ),
                      ],
                      ["{{ stats.events }}"]
                    ),
                    " ",
                    h.span(
                      [
                        h.Class(
                          "mt-1 block text-[0.9rem] text-foreground-muted"
                        ),
                      ],
                      [
                        nc(
                          "landing stats",
                          "event",
                          "events",
                          model.stats.events
                        ),
                      ]
                    ),
                  ]
                ),
                h.p(
                  [h.Class("m-0")],
                  [
                    h.span(
                      [
                        h.Class(
                          "block text-[2.1rem] font-extrabold tracking-[-0.02em] leading-none tabular-nums"
                        ),
                      ],
                      ["{{ stats.sessions }}"]
                    ),
                    " ",
                    h.span(
                      [
                        h.Class(
                          "mt-1 block text-[0.9rem] text-foreground-muted"
                        ),
                      ],
                      [
                        nc(
                          "landing stats",
                          "session",
                          "sessions",
                          model.stats.sessions
                        ),
                      ]
                    ),
                  ]
                ),
              ]
            ),
          ]
        ),
      ]
    ),
  ];
};
