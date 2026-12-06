import type { Html } from "effect/ui/html";

import type { LandingFlags } from "../../../landing/flags.js";
import { contactCta } from "./contact-cta.js";
import type { LandingContext } from "./context.js";

export const orgFinal = <M>(
  model: LandingFlags,
  context: LandingContext,
  h: Html.H<M>
) => {
  const { t } = context.translator;

  return [
    h.section
      .class("pt-16 pb-4 group-has-[#aud-gracz:checked]/aud:hidden")
      .attr("aria-labelledby", "final-heading")
      .children(
        h.div.class("max-w-7xl mx-auto px-4 md:px-6 lg:px-8").children(
          h.div
            .class(
              "dark reveal bg-warm-900 text-warm-50 rounded-3xl px-4 py-10 text-left sm:px-8 sm:py-14 sm:text-center [&_:focus-visible]:outline-[#fdfcfb] print:bg-transparent print:border print:border-border print:text-foreground"
            )
            .children(
              h.h2
                .id("final-heading")
                .class(
                  "text-[clamp(1.6rem,3.4vw,2.3rem)] font-extrabold tracking-[-0.02em] leading-[1.12] text-warm-50 print:text-foreground"
                )
                .children(t("Have an event to run?")),
              h.p
                .class(
                  "mt-4 sm:mx-auto max-w-[34rem] text-warm-400 text-[1.05rem] print:text-foreground-secondary"
                )
                .children(
                  t(
                    "Write to us. We will map your process into Zagrajmy and prepare a first version of your event to click through."
                  )
                ),
              contactCta(
                {
                  extraClass: "mt-[2.2rem] sm:justify-center sm:gap-4",
                  noteClass: "max-w-[34rem] sm:mx-auto",
                },
                model,
                context,
                h
              )
            )
        )
      ),
  ];
};
