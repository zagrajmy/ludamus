import type { Html } from "effect/ui/html";

import type { LandingFlags } from "../../../landing/flags.js";
import type { LandingContext } from "./context.js";

const paperRow =
  "flex gap-[0.8rem] border-t border-[#e7e5e4] py-[0.45rem] text-[0.82rem]";

const paperTime = "tabular-nums font-semibold text-[#78716c] min-w-12";

export const printSection = <M>(
  model: LandingFlags,
  context: LandingContext,
  h: Html.H<M>
) => {
  const { t, tc } = context.translator;

  const t_papers = t(
    "Sample printouts: the Saturday schedule in A4 and a door card for the Workshop room."
  );

  return [
    h.section
      .class(
        "py-[clamp(3.5rem,8vh,6rem)] bg-bg-tertiary border-y border-border group-has-[#aud-gracz:checked]/aud:hidden"
      )
      .attr("aria-labelledby", "pr-heading")
      .children(
        h.div
          .class(
            "max-w-7xl mx-auto px-4 md:px-6 lg:px-8 grid grid-cols-[minmax(0,26rem)_minmax(0,1fr)] gap-12 items-center max-[56rem]:grid-cols-1"
          )
          .children(
            h.div.children(
              h.p
                .class(
                  "text-[0.78rem] font-bold tracking-[0.12em] uppercase text-primary-hover mb-2"
                )
                .children(tc("landing walkthrough step", "Print")),
              h.h2
                .id("pr-heading")
                .class(
                  "text-[clamp(1.6rem,3.4vw,2.3rem)] font-extrabold tracking-[-0.02em] leading-[1.12]"
                )
                .children(t("Ctrl+P and done")),
              h.p
                .class("mt-4 text-foreground-secondary")
                .children(
                  t(
                    "The full schedule, the day plan, and the door cards for every room are plain pages in the browser. You open, print, hang. A change in the programme means a fresh printout instead of an evening of assembling files."
                  )
                ),
              h.p
                .class("mt-[1.4rem] inline-flex items-center gap-2")
                .children(
                  h.span
                    .class(
                      "inline-flex items-center gap-[0.4rem] border border-border rounded-lg bg-bg-secondary px-[0.8rem] py-[0.45rem] font-semibold text-[0.9rem]"
                    )
                    .attr("aria-hidden", "true")
                    .children(h.span.children("🖨"), " ", t("Print")),
                  h.span
                    .class("text-[0.85rem] text-foreground-muted")
                    .children(t("or Ctrl+P (⌘P on a Mac)"))
                )
            ),
            h.div
              .class(
                "relative w-full max-w-[36rem] justify-self-end min-h-[22rem] max-[36rem]:min-h-[26rem]"
              )
              .attr("role", "img")
              .attr("aria-label", t_papers)
              .children(
                h.div
                  .class(
                    "absolute bg-white dark:bg-[#f2efeb] text-[#1c1917] rounded-lg shadow-[0_10px_30px_rgba(0,0,0,0.12)] px-[1.4rem] py-[1.3rem] w-[min(24rem,88%)] left-0 top-0 rotate-[-1.4deg]"
                  )
                  .attr("aria-hidden", "true")
                  .children(
                    h.p
                      .class(
                        "text-[0.65rem] tracking-[0.1em] uppercase text-[#78716c]"
                      )
                      .children(
                        t("Board Game Days 2026"),
                        " · ",
                        t("Saturday, 14 March")
                      ),
                    h.h3
                      .class(
                        "text-[1.15rem] font-extrabold mt-[0.2rem] mb-[0.7rem]"
                      )
                      .children(t("Schedule")),
                    h.div
                      .class(paperRow)
                      .children(
                        h.b.class(paperTime).children("10:00"),
                        " ",
                        t("Opening talk"),
                        " · ",
                        t("Room A")
                      ),
                    h.div
                      .class(paperRow)
                      .children(
                        h.b.class(paperTime).children("10:00"),
                        " ",
                        t("Self-publishing: a survival guide"),
                        " · ",
                        t("Room B")
                      ),
                    h.div
                      .class(paperRow)
                      .children(
                        h.b.class(paperTime).children("12:00"),
                        " ",
                        t("Board game prototyping workshop"),
                        " · ",
                        t("Workshop room")
                      ),
                    h.div
                      .class(paperRow)
                      .children(
                        h.b.class(paperTime).children("15:00"),
                        " ",
                        t("Painting miniatures for beginners"),
                        " · ",
                        t("Room A")
                      ),
                    h.p
                      .class("mt-3 text-[0.72rem] text-[#78716c] tabular-nums")
                      .children(
                        t("saturday-schedule.pdf"),
                        " · ",
                        t("A4 · ready to print")
                      )
                  ),
                h.div
                  .class(
                    "absolute bg-white dark:bg-[#f2efeb] text-[#1c1917] rounded-lg shadow-[0_10px_30px_rgba(0,0,0,0.12)] px-[1.4rem] py-[1.3rem] w-[min(16rem,70%)] right-0 bottom-0 rotate-[2deg] max-[36rem]:-bottom-4"
                  )
                  .attr("aria-hidden", "true")
                  .children(
                    h.p
                      .class(
                        "text-[0.65rem] tracking-[0.1em] uppercase text-[#78716c]"
                      )
                      .children(t("Door card")),
                    h.h3
                      .class(
                        "text-[1.15rem] font-extrabold mt-[0.2rem] mb-[0.7rem]"
                      )
                      .children(t("Workshop room")),
                    h.div
                      .class(paperRow)
                      .children(
                        h.b.class(paperTime).children("12:00"),
                        " ",
                        t("Board game prototyping workshop")
                      ),
                    h.div
                      .class(paperRow)
                      .children(
                        h.b.class(paperTime).children("15:00"),
                        " ",
                        t("Publisher Q&A")
                      )
                  )
              )
          )
      ),
  ];
};
