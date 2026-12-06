import type { Html } from "effect/ui/html";

import type { LandingFlags } from "../../../landing/flags.js";
import type { LandingContext } from "./context.js";

export const orgProblem = <M>(
  model: LandingFlags,
  context: LandingContext,
  h: Html.H<M>
) => {
  const { t, tc } = context.translator;

  return [
    h.section
      .class(
        "bg-bg-secondary border-y border-border py-12 group-has-[#aud-gracz:checked]/aud:hidden"
      )
      .attr("aria-labelledby", "landing-problem-heading")
      .children(
        h.div.class("max-w-7xl mx-auto px-4 md:px-6 lg:px-8").children(
          h.h2
            .id("landing-problem-heading")
            .class(
              "reveal text-[clamp(1.6rem,3.4vw,2.3rem)] font-extrabold tracking-[-0.02em] leading-[1.12] max-w-[24ch]"
            )
            .children(t("Your event programme should not live in five places")),
          h.p
            .class(
              "reveal mt-4 text-[1.08rem] text-foreground-secondary max-w-[38rem]"
            )
            .children(
              t(
                "Proposals in a form. Decisions in email. Room changes in a spreadsheet. Attendee questions in chat. You can survive one event like that, but it is a bad way to work."
              )
            ),
          h.div
            .class("reveal mt-6 flex flex-wrap gap-2")
            .attr("aria-hidden", "true")
            .children(
              h.span
                .class(
                  "text-sm font-medium text-foreground-secondary bg-bg-tertiary border border-border rounded-full px-[0.875rem] py-[0.3rem]"
                )
                .children(
                  h.s
                    .class(
                      "text-foreground-muted decoration-primary decoration-2"
                    )
                    .children(tc("landing chaos chip", "form"))
                ),
              " ",
              h.span
                .class(
                  "text-sm font-medium text-foreground-secondary bg-bg-tertiary border border-border rounded-full px-[0.875rem] py-[0.3rem]"
                )
                .children(
                  h.s
                    .class(
                      "text-foreground-muted decoration-primary decoration-2"
                    )
                    .children(tc("landing chaos chip", "email"))
                ),
              " ",
              h.span
                .class(
                  "text-sm font-medium text-foreground-secondary bg-bg-tertiary border border-border rounded-full px-[0.875rem] py-[0.3rem]"
                )
                .children(
                  h.s
                    .class(
                      "text-foreground-muted decoration-primary decoration-2"
                    )
                    .children(tc("landing chaos chip", "spreadsheet"))
                ),
              " ",
              h.span
                .class(
                  "text-sm font-medium text-foreground-secondary bg-bg-tertiary border border-border rounded-full px-[0.875rem] py-[0.3rem]"
                )
                .children(
                  h.s
                    .class(
                      "text-foreground-muted decoration-primary decoration-2"
                    )
                    .children(tc("landing chaos chip", "chat"))
                )
            )
        )
      ),
  ];
};
