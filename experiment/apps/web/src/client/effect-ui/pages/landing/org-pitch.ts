import type { Html } from "effect/ui/html";

import type { LandingFlags } from "../../../landing/flags.js";
import { contactCopyChip } from "./contact-cta.js";
import type { LandingContext } from "./context.js";

export const orgPitch = <M>(
  model: LandingFlags,
  context: LandingContext,
  h: Html.H<M>
) => {
  const { t } = context.translator;

  const t_aud = t("Who is it for");

  const t_mid = t("Write to us");

  return [
    h.section
      .class(
        "pb-[clamp(3rem,7vh,5rem)] group-has-[#aud-gracz:checked]/aud:hidden"
      )
      .attr("aria-label", t_aud)
      .children(
        h.div
          .class("max-w-7xl mx-auto px-4 md:px-6 lg:px-8")
          .children(
            h.div
              .class(
                "reveal card grid grid-cols-2 max-[52rem]:grid-cols-1 gap-x-10 gap-y-5 px-7 py-[1.6rem]"
              )
              .children(
                h.div.children(
                  h.span
                    .class(
                      "block text-[0.74rem] font-bold tracking-[0.12em] uppercase mb-[0.4rem] text-primary-hover"
                    )
                    .children(t("Conference")),
                  h.p
                    .class("text-foreground-secondary text-[0.98rem]")
                    .children(
                      h.strong
                        .class("text-foreground font-semibold")
                        .children(t("Plays all six acts:")),
                      " ",
                      t(
                        "from speaker proposals, through review and the room grid, to enrollment and door printouts."
                      )
                    )
                ),
                h.div.children(
                  h.span
                    .class(
                      "block text-[0.74rem] font-bold tracking-[0.12em] uppercase mb-[0.4rem] text-secondary-hover"
                    )
                    .children(t("Meetup")),
                  h.p
                    .class("text-foreground-secondary text-[0.98rem]")
                    .children(
                      h.strong
                        .class("text-foreground font-semibold")
                        .children(
                          t("Usually starts with Publish and Enrollment.")
                        ),
                      " ",
                      t(
                        "When more people show up, you add proposals, the schedule, and print to a setup that already works."
                      )
                    )
                )
              )
          )
      ),
    h.section
      .class(
        "pb-[clamp(3rem,7vh,5rem)] group-has-[#aud-gracz:checked]/aud:hidden"
      )
      .attr("aria-label", t_mid)
      .children(
        h.div
          .class("max-w-7xl mx-auto px-4 md:px-6 lg:px-8 text-center")
          .children(
            h.p
              .class("text-[1.15rem] font-semibold mb-4")
              .children(t("Is this what your next event should look like?")),
            h.a
              .class("btn btn-primary")
              .attr(
                "href",
                `mailto:${model.contactEmail}?subject=${t("A plan for my event")}`
              )
              .children(t("Run your event with Zagrajmy")),
            h.p
              .class("mt-3 text-sm text-foreground-muted")
              .children(
                t("or write to"),
                " ",
                contactCopyChip(model, context, h)
              )
          )
      ),
  ];
};
