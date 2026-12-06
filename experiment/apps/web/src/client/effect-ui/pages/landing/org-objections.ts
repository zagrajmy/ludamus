import type { Html } from "effect/ui/html";

import type { LandingFlags } from "../../../landing/flags.js";
import type { LandingContext } from "./context.js";

const objectionCard =
  "reveal bg-bg-tertiary border border-border rounded-[1.1rem] shadow-sm px-6 py-[1.4rem]";

const objectionTitle = "text-[1.08rem] font-bold tracking-[-0.01em]";

const stepItem =
  "flex gap-[0.7rem] items-start text-[0.92rem] text-foreground-secondary";

const stepNumber =
  "flex-none w-[1.1rem] text-right text-[0.8rem] font-semibold tabular-nums text-foreground-muted";

const objectionBody = "mt-[0.6rem] text-[0.95rem] text-foreground-secondary";

export const orgObjections = <M>(
  model: LandingFlags,
  context: LandingContext,
  h: Html.H<M>
) => {
  const { t } = context.translator;

  return [
    h.section
      .class(
        "bg-bg-secondary border-y border-border py-16 group-has-[#aud-gracz:checked]/aud:hidden"
      )
      .attr("aria-labelledby", "objections-heading")
      .children(
        h.div
          .class("max-w-7xl mx-auto px-4 md:px-6 lg:px-8")
          .children(
            h.p
              .class(
                "reveal text-[0.78rem] font-bold tracking-[0.11em] uppercase text-foreground-muted mb-3"
              )
              .children(t("Before you write")),
            h.h2
              .id("objections-heading")
              .class(
                "reveal text-[clamp(1.6rem,3.4vw,2.3rem)] font-extrabold tracking-[-0.02em] leading-[1.12] text-balance"
              )
              .children(t("Four questions you probably have in mind")),
            h.div
              .class("mt-9 grid grid-cols-2 max-[52rem]:grid-cols-1 gap-5")
              .children(
                h.div
                  .class(objectionCard)
                  .children(
                    h.h3
                      .class(objectionTitle)
                      .children(t("What happens after the email?")),
                    h.ol
                      .class("mt-3 grid gap-[0.55rem] list-none p-0")
                      .children(
                        h.li
                          .class(stepItem)
                          .children(
                            h.span
                              .class(stepNumber)
                              .attr("aria-hidden", "true")
                              .children("1"),
                            " ",
                            t(
                              "We reply and set up a short call about how your event works."
                            )
                          ),
                        h.li
                          .class(stepItem)
                          .children(
                            h.span
                              .class(stepNumber)
                              .attr("aria-hidden", "true")
                              .children("2"),
                            " ",
                            t(
                              "We set up the first version: proposals, rooms, time slots, the page."
                            )
                          ),
                        h.li
                          .class(stepItem)
                          .children(
                            h.span
                              .class(stepNumber)
                              .attr("aria-hidden", "true")
                              .children("3"),
                            " ",
                            t(
                              "You click through it with us and we publish when you decide it is ready."
                            )
                          )
                      )
                  ),
                h.div
                  .class(objectionCard)
                  .children(
                    h.h3
                      .class(objectionTitle)
                      .children(
                        t("Do I have to retype everything from spreadsheets?")
                      ),
                    h.p
                      .class(objectionBody)
                      .children(
                        t(
                          "Zagrajmy can collect session proposals, but it can also import your existing data from Google Sheets. You come in with what you already have instead of starting from an empty table."
                        )
                      )
                  ),
                h.div
                  .class(objectionCard)
                  .children(
                    h.h3
                      .class(objectionTitle)
                      .children(t("And if I run a small meetup?")),
                    h.p
                      .class(objectionBody)
                      .children(
                        t(
                          "A meetup gets the event page and enrollment with seat limits right away. Setup is one short call, and when you grow into speaker proposals and a room grid, you add them to a setup that already works."
                        )
                      )
                  ),
                h.div
                  .class(objectionCard)
                  .children(
                    h.h3
                      .class(objectionTitle)
                      .children(t("How much does it cost?")),
                    h.p
                      .class(objectionBody)
                      .children(
                        t(
                          "Small meetups — free. For conventions and conferences we agree on terms matched to the scale of the event; before you decide anything, you get a concrete written proposal."
                        )
                      ),
                    h.p
                      .class(objectionBody)
                      .children(
                        t(
                          "Zagrajmy is open source (AGPL), so you can run it yourself."
                        )
                      )
                  )
              )
          )
      ),
  ];
};
