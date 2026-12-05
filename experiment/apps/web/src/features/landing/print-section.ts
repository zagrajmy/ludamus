import type { HtmlBuilder } from "foldkit/html";

import type { LandingMessage } from "../../client/landing/message.js";
import type { LandingModel } from "../../client/landing/model.js";
import type { PageContext } from "../page-context.js";

type H = HtmlBuilder<LandingMessage>;

const paperRow =
  "flex gap-[0.8rem] border-t border-[#e7e5e4] py-[0.45rem] text-[0.82rem]";

const paperTime = "tabular-nums font-semibold text-[#78716c] min-w-12";

export const printSection = (
  model: LandingModel,
  context: PageContext,
  h: H
) => {
  const { t, tc } = context.translator;

  const t_papers = t(
    "Sample printouts: the Saturday schedule in A4 and a door card for the Workshop room."
  );

  return [
    h.section(
      [
        h.Class(
          "py-[clamp(3.5rem,8vh,6rem)] bg-bg-tertiary border-y border-border group-has-[#aud-gracz:checked]/aud:hidden"
        ),
        h.AriaLabelledBy("pr-heading"),
      ],
      [
        h.div(
          [
            h.Class(
              "max-w-7xl mx-auto px-4 md:px-6 lg:px-8 grid grid-cols-[minmax(0,26rem)_minmax(0,1fr)] gap-12 items-center max-[56rem]:grid-cols-1"
            ),
          ],
          [
            h.div(
              [],
              [
                h.p(
                  [
                    h.Class(
                      "text-[0.78rem] font-bold tracking-[0.12em] uppercase text-primary-hover mb-2"
                    ),
                  ],
                  [tc("landing walkthrough step", "Print")]
                ),
                h.h2(
                  [
                    h.Id("pr-heading"),
                    h.Class(
                      "text-[clamp(1.6rem,3.4vw,2.3rem)] font-extrabold tracking-[-0.02em] leading-[1.12]"
                    ),
                  ],
                  [t("Ctrl+P and done")]
                ),
                h.p(
                  [h.Class("mt-4 text-foreground-secondary")],
                  [
                    t(
                      "The full schedule, the day plan, and the door cards for every room are plain pages in the browser. You open, print, hang. A change in the programme means a fresh printout instead of an evening of assembling files."
                    ),
                  ]
                ),
                h.p(
                  [h.Class("mt-[1.4rem] inline-flex items-center gap-2")],
                  [
                    h.span(
                      [
                        h.Class(
                          "inline-flex items-center gap-[0.4rem] border border-border rounded-lg bg-bg-secondary px-[0.8rem] py-[0.45rem] font-semibold text-[0.9rem]"
                        ),
                        h.AriaHidden(true),
                      ],
                      [h.span([], ["🖨"]), " ", t("Print")]
                    ),
                    h.span(
                      [h.Class("text-[0.85rem] text-foreground-muted")],
                      [t("or Ctrl+P (⌘P on a Mac)")]
                    ),
                  ]
                ),
              ]
            ),
            h.div(
              [
                h.Class(
                  "relative w-full max-w-[36rem] justify-self-end min-h-[22rem] max-[36rem]:min-h-[26rem]"
                ),
                h.Role("img"),
                h.AriaLabel(t_papers),
              ],
              [
                h.div(
                  [
                    h.Class(
                      "absolute bg-white dark:bg-[#f2efeb] text-[#1c1917] rounded-lg shadow-[0_10px_30px_rgba(0,0,0,0.12)] px-[1.4rem] py-[1.3rem] w-[min(24rem,88%)] left-0 top-0 rotate-[-1.4deg]"
                    ),
                    h.AriaHidden(true),
                  ],
                  [
                    h.p(
                      [
                        h.Class(
                          "text-[0.65rem] tracking-[0.1em] uppercase text-[#78716c]"
                        ),
                      ],
                      [
                        t("Board Game Days 2026"),
                        " · ",
                        t("Saturday, 14 March"),
                      ]
                    ),
                    h.h3(
                      [
                        h.Class(
                          "text-[1.15rem] font-extrabold mt-[0.2rem] mb-[0.7rem]"
                        ),
                      ],
                      [t("Schedule")]
                    ),
                    h.div(
                      [h.Class(paperRow)],
                      [
                        h.b([h.Class(paperTime)], ["10:00"]),
                        " ",
                        t("Opening talk"),
                        " · ",
                        t("Room A"),
                      ]
                    ),
                    h.div(
                      [h.Class(paperRow)],
                      [
                        h.b([h.Class(paperTime)], ["10:00"]),
                        " ",
                        t("Self-publishing: a survival guide"),
                        " · ",
                        t("Room B"),
                      ]
                    ),
                    h.div(
                      [h.Class(paperRow)],
                      [
                        h.b([h.Class(paperTime)], ["12:00"]),
                        " ",
                        t("Board game prototyping workshop"),
                        " · ",
                        t("Workshop room"),
                      ]
                    ),
                    h.div(
                      [h.Class(paperRow)],
                      [
                        h.b([h.Class(paperTime)], ["15:00"]),
                        " ",
                        t("Painting miniatures for beginners"),
                        " · ",
                        t("Room A"),
                      ]
                    ),
                    h.p(
                      [
                        h.Class(
                          "mt-3 text-[0.72rem] text-[#78716c] tabular-nums"
                        ),
                      ],
                      [
                        t("saturday-schedule.pdf"),
                        " · ",
                        t("A4 · ready to print"),
                      ]
                    ),
                  ]
                ),
                h.div(
                  [
                    h.Class(
                      "absolute bg-white dark:bg-[#f2efeb] text-[#1c1917] rounded-lg shadow-[0_10px_30px_rgba(0,0,0,0.12)] px-[1.4rem] py-[1.3rem] w-[min(16rem,70%)] right-0 bottom-0 rotate-[2deg] max-[36rem]:-bottom-4"
                    ),
                    h.AriaHidden(true),
                  ],
                  [
                    h.p(
                      [
                        h.Class(
                          "text-[0.65rem] tracking-[0.1em] uppercase text-[#78716c]"
                        ),
                      ],
                      [t("Door card")]
                    ),
                    h.h3(
                      [
                        h.Class(
                          "text-[1.15rem] font-extrabold mt-[0.2rem] mb-[0.7rem]"
                        ),
                      ],
                      [t("Workshop room")]
                    ),
                    h.div(
                      [h.Class(paperRow)],
                      [
                        h.b([h.Class(paperTime)], ["12:00"]),
                        " ",
                        t("Board game prototyping workshop"),
                      ]
                    ),
                    h.div(
                      [h.Class(paperRow)],
                      [
                        h.b([h.Class(paperTime)], ["15:00"]),
                        " ",
                        t("Publisher Q&A"),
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
