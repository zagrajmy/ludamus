import type { HtmlBuilder } from "foldkit/html";

import type { LandingMessage } from "../../client/landing/message.js";
import type { LandingModel } from "../../client/landing/model.js";
import type { PageContext } from "../page-context.js";
import { contactCopyChip } from "./contact-cta.js";

type H = HtmlBuilder<LandingMessage>;

export const orgPitch = (model: LandingModel, context: PageContext, h: H) => {
  const { t } = context.translator;

  const t_aud = t("Who is it for");

  const t_mid = t("Write to us");

  return [
    h.section(
      [
        h.Class(
          "pb-[clamp(3rem,7vh,5rem)] group-has-[#aud-gracz:checked]/aud:hidden"
        ),
        h.AriaLabel(t_aud),
      ],
      [
        h.div(
          [h.Class("max-w-7xl mx-auto px-4 md:px-6 lg:px-8")],
          [
            h.div(
              [
                h.Class(
                  "reveal card grid grid-cols-2 max-[52rem]:grid-cols-1 gap-x-10 gap-y-5 px-7 py-[1.6rem]"
                ),
              ],
              [
                h.div(
                  [],
                  [
                    h.span(
                      [
                        h.Class(
                          "block text-[0.74rem] font-bold tracking-[0.12em] uppercase mb-[0.4rem] text-primary-hover"
                        ),
                      ],
                      [t("Conference")]
                    ),
                    h.p(
                      [h.Class("text-foreground-secondary text-[0.98rem]")],
                      [
                        h.strong(
                          [h.Class("text-foreground font-semibold")],
                          [t("Plays all six acts:")]
                        ),
                        " ",
                        t(
                          "from speaker proposals, through review and the room grid, to enrollment and door printouts."
                        ),
                      ]
                    ),
                  ]
                ),
                h.div(
                  [],
                  [
                    h.span(
                      [
                        h.Class(
                          "block text-[0.74rem] font-bold tracking-[0.12em] uppercase mb-[0.4rem] text-secondary-hover"
                        ),
                      ],
                      [t("Meetup")]
                    ),
                    h.p(
                      [h.Class("text-foreground-secondary text-[0.98rem]")],
                      [
                        h.strong(
                          [h.Class("text-foreground font-semibold")],
                          [t("Usually starts with Publish and Enrollment.")]
                        ),
                        " ",
                        t(
                          "When more people show up, you add proposals, the schedule, and print to a setup that already works."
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
    h.section(
      [
        h.Class(
          "pb-[clamp(3rem,7vh,5rem)] group-has-[#aud-gracz:checked]/aud:hidden"
        ),
        h.AriaLabel(t_mid),
      ],
      [
        h.div(
          [h.Class("max-w-7xl mx-auto px-4 md:px-6 lg:px-8 text-center")],
          [
            h.p(
              [h.Class("text-[1.15rem] font-semibold mb-4")],
              [t("Is this what your next event should look like?")]
            ),
            h.a(
              [
                h.Class("btn btn-primary"),
                h.Href(
                  `mailto:${model.contactEmail}?subject=${t("A plan for my event")}`
                ),
              ],
              [t("Run your event with Zagrajmy")]
            ),
            h.p(
              [h.Class("mt-3 text-sm text-foreground-muted")],
              [t("or write to"), " ", contactCopyChip(model, context, h)]
            ),
          ]
        ),
      ]
    ),
  ];
};
