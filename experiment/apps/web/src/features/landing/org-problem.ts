import type { HtmlBuilder } from "foldkit/html";

import type { LandingMessage } from "../../client/landing/message.js";
import type { LandingModel } from "../../client/landing/model.js";
import type { PageContext } from "../page-context.js";

type H = HtmlBuilder<LandingMessage>;

export const orgProblem = (model: LandingModel, context: PageContext, h: H) => {
  const { t, tc } = context.translator;

  return [
    h.section(
      [
        h.Class(
          "bg-bg-secondary border-y border-border py-12 group-has-[#aud-gracz:checked]/aud:hidden"
        ),
        h.AriaLabelledBy("landing-problem-heading"),
      ],
      [
        h.div(
          [h.Class("max-w-7xl mx-auto px-4 md:px-6 lg:px-8")],
          [
            h.h2(
              [
                h.Id("landing-problem-heading"),
                h.Class(
                  "reveal text-[clamp(1.6rem,3.4vw,2.3rem)] font-extrabold tracking-[-0.02em] leading-[1.12] max-w-[24ch]"
                ),
              ],
              [t("Your event programme should not live in five places")]
            ),
            h.p(
              [
                h.Class(
                  "reveal mt-4 text-[1.08rem] text-foreground-secondary max-w-[38rem]"
                ),
              ],
              [
                t(
                  "Proposals in a form. Decisions in email. Room changes in a spreadsheet. Attendee questions in chat. You can survive one event like that, but it is a bad way to work."
                ),
              ]
            ),
            h.div(
              [h.Class("reveal mt-6 flex flex-wrap gap-2"), h.AriaHidden(true)],
              [
                h.span(
                  [
                    h.Class(
                      "text-sm font-medium text-foreground-secondary bg-bg-tertiary border border-border rounded-full px-[0.875rem] py-[0.3rem]"
                    ),
                  ],
                  [
                    h.s(
                      [
                        h.Class(
                          "text-foreground-muted decoration-primary decoration-2"
                        ),
                      ],
                      [tc("landing chaos chip", "form")]
                    ),
                  ]
                ),
                " ",
                h.span(
                  [
                    h.Class(
                      "text-sm font-medium text-foreground-secondary bg-bg-tertiary border border-border rounded-full px-[0.875rem] py-[0.3rem]"
                    ),
                  ],
                  [
                    h.s(
                      [
                        h.Class(
                          "text-foreground-muted decoration-primary decoration-2"
                        ),
                      ],
                      [tc("landing chaos chip", "email")]
                    ),
                  ]
                ),
                " ",
                h.span(
                  [
                    h.Class(
                      "text-sm font-medium text-foreground-secondary bg-bg-tertiary border border-border rounded-full px-[0.875rem] py-[0.3rem]"
                    ),
                  ],
                  [
                    h.s(
                      [
                        h.Class(
                          "text-foreground-muted decoration-primary decoration-2"
                        ),
                      ],
                      [tc("landing chaos chip", "spreadsheet")]
                    ),
                  ]
                ),
                " ",
                h.span(
                  [
                    h.Class(
                      "text-sm font-medium text-foreground-secondary bg-bg-tertiary border border-border rounded-full px-[0.875rem] py-[0.3rem]"
                    ),
                  ],
                  [
                    h.s(
                      [
                        h.Class(
                          "text-foreground-muted decoration-primary decoration-2"
                        ),
                      ],
                      [tc("landing chaos chip", "chat")]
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
