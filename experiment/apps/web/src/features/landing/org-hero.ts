import type { HtmlBuilder } from "foldkit/html";

import type { LandingMessage } from "../../client/landing/message.js";
import type { LandingModel } from "../../client/landing/model.js";
import type { PageContext } from "../page-context.js";
import { audienceSwitch } from "./audience-switch.js";

type H = HtmlBuilder<LandingMessage>;

const cardTitle =
  "text-[0.9375rem] font-semibold tracking-[-0.01em] leading-[1.3]";

const cardMeta =
  "mt-1.5 text-[0.8125rem] text-foreground-muted flex flex-wrap gap-x-2 gap-y-1 items-center tabular-nums";

export const orgHero = (model: LandingModel, context: PageContext, h: H) => {
  const { t } = context.translator;

  const t_sheet = t(
    "A caricature of a spreadsheet full of errors, crossed out in red like an editor's proof"
  );

  return [
    h.section(
      [
        h.Class(
          "pt-10 pb-[4.5rem] max-[30rem]:pt-6 group-has-[#aud-gracz:checked]/aud:hidden"
        ),
        h.AriaLabelledBy("landing-hero-heading"),
      ],
      [
        h.div(
          [h.Class("max-w-7xl mx-auto px-4 md:px-6 lg:px-8")],
          [
            h.div(
              [
                h.Class(
                  "ld d1 mb-6 flex justify-end max-[30rem]:justify-center lg:float-right lg:mb-0 lg:ml-8"
                ),
              ],
              [audienceSwitch(context, h)]
            ),
            h.h1(
              [
                h.Id("landing-hero-heading"),
                h.Class(
                  "ld d2 text-[clamp(2rem,4.6vw,3.25rem)] font-extrabold tracking-[-0.03em] leading-[1.08] max-w-[52rem] text-balance"
                ),
              ],
              [
                t("Event organization"),
                " ",
                h.span(
                  [h.Class("strike-phrase relative inline-block")],
                  [
                    t("without spreadsheet chaos"),
                    h.svg(
                      [
                        h.ViewBox("0 0 300 24"),
                        h.PreserveAspectRatio("none"),
                        h.AriaHidden(true),
                      ],
                      [
                        h.path([
                          h.D("M6 14 C 80 18, 150 10, 224 14 S 288 12, 295 13"),
                          h.StrokeWidth("5"),
                          h.VectorEffect("non-scaling-stroke"),
                        ]),
                      ]
                    ),
                  ]
                ),
              ]
            ),
            h.p(
              [
                h.Class(
                  "ld d3 mt-[1.4rem] text-[clamp(1.05rem,2vw,1.25rem)] text-foreground-secondary max-w-xl"
                ),
              ],
              [
                t(
                  "Bring the event. We help set up proposals, programme, enrollment, and the public page in Zagrajmy."
                ),
              ]
            ),
            h.div(
              [
                h.Class(
                  "ld d4 mt-[2.2rem] flex flex-wrap items-center gap-4 max-[26rem]:*:w-full"
                ),
              ],
              [
                h.a(
                  [
                    h.Class("btn btn-primary"),
                    h.Href(
                      `mailto:${model.contactEmail}?subject=${t("My event in Zagrajmy")}`
                    ),
                  ],
                  [
                    h.span(
                      [h.Class("hidden min-[30rem]:inline")],
                      [t("Run your event with Zagrajmy")]
                    ),
                    " ",
                    h.span(
                      [h.Class("min-[30rem]:hidden")],
                      [t("Run your event")]
                    ),
                  ]
                ),
                " ",
                h.a(
                  [
                    h.Class("btn btn-secondary"),
                    h.Href(model.showcaseUrl),
                    h.Target("_blank"),
                    h.Rel("noopener"),
                  ],
                  [t("See a real event's page")]
                ),
              ]
            ),
            h.div(
              [
                h.Class(
                  "ld d5 mt-12 grid grid-cols-[1.08fr_auto_1fr] items-stretch gap-6 max-[56rem]:grid-cols-1 max-[56rem]:gap-5"
                ),
              ],
              [
                h.div(
                  [],
                  [
                    h.p(
                      [
                        h.Class(
                          "text-xs font-semibold tracking-[0.1em] uppercase text-foreground-muted mb-[0.625rem] flex items-center gap-2 after:content-[''] after:h-px after:flex-1 after:bg-border"
                        ),
                      ],
                      [
                        h.span(
                          [],
                          [
                            t("Before"),
                            h.span(
                              [h.AriaHidden(true)],
                              [": program_FINAL_2(1).xlsx"]
                            ),
                          ]
                        ),
                      ]
                    ),
                    h.div(
                      [
                        h.Class("relative"),
                        h.Role("img"),
                        h.AriaLabel(t_sheet),
                      ],
                      [
                        h.div(
                          [
                            h.Class(
                              "sheet overflow-hidden rounded-md border border-border bg-bg-secondary text-[0.8125rem] tabular-nums"
                            ),
                          ],
                          [
                            h.div(
                              [h.Class("overflow-x-auto")],
                              [
                                h.table(
                                  [h.AriaHidden(true)],
                                  [
                                    h.colgroup(
                                      [],
                                      [
                                        h.col([h.Class("rowno")]),
                                        h.col([h.Class("w-[30%]")]),
                                        h.col([h.Class("w-[11%]")]),
                                        h.col([h.Class("w-[23%]")]),
                                        h.col([h.Class("w-[26%]")]),
                                        h.col([h.Class("w-[10%]")]),
                                      ]
                                    ),
                                    h.thead(
                                      [],
                                      [
                                        h.tr(
                                          [],
                                          [
                                            h.th([h.Class("rowno")], []),
                                            h.th([], ["A"]),
                                            h.th([], ["B"]),
                                            h.th([], ["C"]),
                                            h.th([], ["D"]),
                                            h.th([], ["E"]),
                                          ]
                                        ),
                                      ]
                                    ),
                                    h.tbody(
                                      [],
                                      [
                                        h.tr(
                                          [],
                                          [
                                            h.td([h.Class("rowno")], ["1"]),
                                            h.td([], [t("Opening talk")]),
                                            h.td([], ["10:00"]),
                                            h.td([], [t("Room A")]),
                                            h.td(
                                              [h.Class("comm")],
                                              [t("ok? who confirms")]
                                            ),
                                            h.td([], []),
                                          ]
                                        ),
                                        h.tr(
                                          [],
                                          [
                                            h.td([h.Class("rowno")], ["2"]),
                                            h.td(
                                              [],
                                              [t("Self-publishing — Piotrek")]
                                            ),
                                            h.td([], ["10:00"]),
                                            h.td(
                                              [h.Class("yell shout")],
                                              [t("room?? CHANGED")]
                                            ),
                                            h.td(
                                              [h.Class("comm")],
                                              [t("asked in chat")]
                                            ),
                                            h.td([], []),
                                          ]
                                        ),
                                        h.tr(
                                          [h.Class("dup")],
                                          [
                                            h.td([h.Class("rowno")], ["3"]),
                                            h.td(
                                              [],
                                              [t("self publishing guide")]
                                            ),
                                            h.td([], ["10;00"]),
                                            h.td([], [t("Room B")]),
                                            h.td(
                                              [h.Class("comm")],
                                              [t("duplicate?")]
                                            ),
                                            h.td(
                                              [h.Class("err")],
                                              [t("#REF!")]
                                            ),
                                          ]
                                        ),
                                        h.tr(
                                          [],
                                          [
                                            h.td([h.Class("rowno")], ["4"]),
                                            h.td(
                                              [],
                                              [t("Prototyping workshop")]
                                            ),
                                            h.td([], ["12:00"]),
                                            h.td([], [t("Workshop rm.")]),
                                            h.td(
                                              [h.Class("shout")],
                                              [t("12/12 DO NOT ADD")]
                                            ),
                                            h.td([], []),
                                          ]
                                        ),
                                        h.tr(
                                          [h.Class("dup")],
                                          [
                                            h.td([h.Class("rowno")], ["5"]),
                                            h.td(
                                              [],
                                              [t("Prototyping workshop")]
                                            ),
                                            h.td([], ["12:00"]),
                                            h.td(
                                              [h.Class("comm")],
                                              [t("workshop room??")]
                                            ),
                                            h.td(
                                              [h.Class("yell")],
                                              [t("Ala+Ola+2? see DM")]
                                            ),
                                            h.td([], []),
                                          ]
                                        ),
                                        h.tr(
                                          [],
                                          [
                                            h.td([h.Class("rowno")], ["6"]),
                                            h.td([], [t("Miniature painting")]),
                                            h.td([], ["15:00"]),
                                            h.td([], [t("Room A")]),
                                            h.td(
                                              [h.Class("selcell")],
                                              [t("free: 3? 5?")]
                                            ),
                                            h.td([], []),
                                          ]
                                        ),
                                        h.tr(
                                          [],
                                          [
                                            h.td([h.Class("rowno")], ["7"]),
                                            h.td([], [t("Publisher Q&A")]),
                                            h.td([], ["15:00"]),
                                            h.td(
                                              [h.Class("err")],
                                              [t("Room B ⚠ clash")]
                                            ),
                                            h.td(
                                              [h.Class("shout")],
                                              [t("see email 12.02!!")]
                                            ),
                                            h.td(
                                              [h.Class("err")],
                                              [t("#REF!")]
                                            ),
                                          ]
                                        ),
                                      ]
                                    ),
                                  ]
                                ),
                              ]
                            ),
                            h.div(
                              [
                                h.Class(
                                  "flex gap-px border-t border-border bg-border text-[0.6875rem] text-foreground-secondary"
                                ),
                                h.AriaHidden(true),
                              ],
                              [
                                h.span(
                                  [
                                    h.Class(
                                      "px-2.5 py-1 whitespace-nowrap bg-bg-tertiary"
                                    ),
                                  ],
                                  ["program_v7"]
                                ),
                                " ",
                                h.span(
                                  [
                                    h.Class(
                                      "px-2.5 py-1 whitespace-nowrap bg-bg-tertiary"
                                    ),
                                  ],
                                  ["program_FINAL"]
                                ),
                                " ",
                                h.span(
                                  [
                                    h.Class(
                                      "px-2.5 py-1 whitespace-nowrap bg-bg-secondary font-semibold"
                                    ),
                                  ],
                                  ["ver_FINAL_2(1)"]
                                ),
                              ]
                            ),
                          ]
                        ),
                        h.svg(
                          [
                            h.Class("strike-big"),
                            h.ViewBox("0 0 420 300"),
                            h.PreserveAspectRatio("none"),
                            h.AriaHidden(true),
                          ],
                          [
                            h.path([
                              h.D(
                                "M 26 278 C 110 236, 208 148, 300 76 S 390 22, 402 14"
                              ),
                              h.StrokeWidth("9"),
                              h.VectorEffect("non-scaling-stroke"),
                            ]),
                          ]
                        ),
                      ]
                    ),
                  ]
                ),
                h.div(
                  [
                    h.Class(
                      "self-center text-primary flex items-center justify-center pt-6 max-[56rem]:p-0 max-[56rem]:rotate-90 max-[56rem]:justify-self-center"
                    ),
                    h.AriaHidden(true),
                  ],
                  [
                    h.svg(
                      [
                        h.Class("w-10 h-10"),
                        h.ViewBox("0 0 40 40"),
                        h.Fill("none"),
                        h.Stroke("currentColor"),
                        h.StrokeWidth("3"),
                        h.StrokeLinecap("round"),
                        h.StrokeLinejoin("round"),
                      ],
                      [h.path([h.D("M6 20 H 32 M 23 11 L 32 20 L 23 29")])]
                    ),
                  ]
                ),
                h.div(
                  [],
                  [
                    h.p(
                      [
                        h.Class(
                          "text-xs font-semibold tracking-[0.1em] uppercase text-secondary-hover mb-[0.625rem] flex items-center gap-2 after:content-[''] after:h-px after:flex-1 after:bg-border"
                        ),
                      ],
                      [t("After: in Zagrajmy")]
                    ),
                    h.div(
                      [h.Class("flex flex-col gap-[0.875rem]")],
                      [
                        h.p(
                          [
                            h.Class(
                              "text-sm font-semibold text-foreground-secondary flex flex-wrap gap-x-2 gap-y-1 items-baseline mb-[0.125rem]"
                            ),
                          ],
                          [
                            t("Board Game Days 2026"),
                            " ",
                            h.span(
                              [h.Class("font-normal text-foreground-muted")],
                              [t("Sat–Sun, 14–15 March")]
                            ),
                          ]
                        ),
                        h.article(
                          [h.Class("card px-4 py-[0.875rem]")],
                          [
                            h.div(
                              [
                                h.Class(
                                  "flex justify-between gap-3 items-start"
                                ),
                              ],
                              [
                                h.h3([h.Class(cardTitle)], [t("Opening talk")]),
                                h.span(
                                  [
                                    h.Class(
                                      "inline-flex items-center text-xs font-semibold px-2.5 py-0.5 rounded-full whitespace-nowrap shrink-0 bg-success-bg text-success-text"
                                    ),
                                  ],
                                  [t("Accepted")]
                                ),
                              ]
                            ),
                            h.p(
                              [h.Class(cardMeta)],
                              [
                                h.span([], ["10:00"]),
                                h.span([h.Class("text-border")], ["·"]),
                                h.span([], [t("Room A")]),
                              ]
                            ),
                          ]
                        ),
                        h.article(
                          [h.Class("card px-4 py-[0.875rem]")],
                          [
                            h.div(
                              [
                                h.Class(
                                  "flex justify-between gap-3 items-start"
                                ),
                              ],
                              [
                                h.h3(
                                  [h.Class(cardTitle)],
                                  [t("Board game prototyping workshop")]
                                ),
                                h.span(
                                  [
                                    h.Class(
                                      "inline-flex items-center text-xs font-semibold px-2.5 py-0.5 rounded-full whitespace-nowrap shrink-0 bg-bg-tertiary text-foreground-secondary"
                                    ),
                                  ],
                                  [t("Full · 12/12")]
                                ),
                              ]
                            ),
                            h.p(
                              [h.Class(cardMeta)],
                              [
                                h.span([], ["12:00"]),
                                h.span([h.Class("text-border")], ["·"]),
                                h.span([], [t("Workshop room")]),
                                h.span([h.Class("text-border")], ["·"]),
                                h.span(
                                  [h.Class("text-foreground-secondary")],
                                  ["Radowit"]
                                ),
                              ]
                            ),
                            h.a(
                              [
                                h.Class(
                                  "mt-2 inline-block text-[0.8125rem] font-medium text-primary-hover hover:underline hover:underline-offset-[3px]"
                                ),
                                h.Href("#zapisy-grupowe"),
                              ],
                              [t("Join the waiting list")]
                            ),
                          ]
                        ),
                        h.article(
                          [h.Class("card px-4 py-[0.875rem]")],
                          [
                            h.div(
                              [
                                h.Class(
                                  "flex justify-between gap-3 items-start"
                                ),
                              ],
                              [
                                h.h3(
                                  [h.Class(cardTitle)],
                                  [t("Painting miniatures for beginners")]
                                ),
                                h.span(
                                  [
                                    h.Class(
                                      "inline-flex items-center text-xs font-semibold px-2.5 py-0.5 rounded-full whitespace-nowrap shrink-0 bg-secondary-light text-secondary-hover"
                                    ),
                                  ],
                                  [t("3 spots free")]
                                ),
                              ]
                            ),
                            h.p(
                              [h.Class(cardMeta)],
                              [
                                h.span([], ["15:00"]),
                                h.span([h.Class("text-border")], ["·"]),
                                h.span([], [t("Room A")]),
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
          ]
        ),
      ]
    ),
  ];
};
