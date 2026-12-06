import type { Html } from "effect/ui/html";

import type { LandingFlags } from "../../../landing/flags.js";
import type { LandingContext } from "./context.js";
import { conventionCards } from "./convention-cards.js";

export const orgProof = <M>(
  model: LandingFlags,
  context: LandingContext,
  h: Html.H<M>
) => {
  const { t, nc } = context.translator;

  return [
    h.section
      .class("pb-[4.5rem] group-has-[#aud-gracz:checked]/aud:hidden")
      .attr("aria-labelledby", "org-proof-heading")
      .children(
        h.div
          .class("max-w-7xl mx-auto px-4 md:px-6 lg:px-8")
          .children(
            h.h2
              .id("org-proof-heading")
              .class(
                "reveal text-[0.78rem] font-bold tracking-[0.11em] uppercase text-foreground-muted mb-3"
              )
              .children(t("Events")),
            h.p
              .class(
                "reveal text-[1.05rem] text-foreground-secondary max-w-[38rem] mb-5"
              )
              .children(
                t(
                  "The programme and enrollment of these events run in Zagrajmy."
                )
              ),
            h.div.class("reveal mb-6").children(conventionCards(model, h)),
            h.div
              .class("reveal flex flex-wrap gap-x-12 gap-y-4")
              .children(
                h.p
                  .class("m-0")
                  .children(
                    h.span
                      .class(
                        "block text-[2.1rem] font-extrabold tracking-[-0.02em] leading-none tabular-nums"
                      )
                      .children(String(model.stats.events)),
                    " ",
                    h.span
                      .class("mt-1 block text-[0.9rem] text-foreground-muted")
                      .children(
                        nc(
                          "landing stats",
                          "event",
                          "events",
                          model.stats.events
                        )
                      )
                  ),
                h.p
                  .class("m-0")
                  .children(
                    h.span
                      .class(
                        "block text-[2.1rem] font-extrabold tracking-[-0.02em] leading-none tabular-nums"
                      )
                      .children(String(model.stats.sessions)),
                    " ",
                    h.span
                      .class("mt-1 block text-[0.9rem] text-foreground-muted")
                      .children(
                        nc(
                          "landing stats",
                          "session",
                          "sessions",
                          model.stats.sessions
                        )
                      )
                  )
              )
          )
      ),
  ];
};
