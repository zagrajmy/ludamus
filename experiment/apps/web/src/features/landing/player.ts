import type { HtmlBuilder } from "foldkit/html";

import type { LandingMessage } from "../../client/landing/message.js";
import type { LandingModel } from "../../client/landing/model.js";
import type { PageContext } from "../page-context.js";
import { audienceSwitch } from "./audience-switch.js";
import { conventionCards } from "./convention-cards.js";
import { encounterCards } from "./encounter-cards.js";
import { encounterPage } from "./encounter-page.js";

type H = HtmlBuilder<LandingMessage>;

const cardHeading = "text-[1.05rem] font-bold tracking-[-0.01em] mb-2";

const iconRow =
  "flex gap-2 items-center text-foreground-secondary text-[0.84rem] mt-1";

const rowIcon = "w-3.5 h-3.5 flex-none text-foreground-muted";

const cardFooter = "flex justify-between items-center mt-[0.7rem]";

const seatCount =
  "inline-flex items-center gap-[0.35rem] text-secondary font-semibold text-[0.86rem] tabular-nums";

export const player = (model: LandingModel, context: PageContext, h: H) => {
  const { t } = context.translator;

  return [
    h.section(
      [
        h.Class(
          "hidden group-has-[#aud-gracz:checked]/aud:block pt-10 pb-[4.5rem] max-[30rem]:pt-6"
        ),
        h.AriaLabelledBy("g-hero-heading"),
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
                h.Id("g-hero-heading"),
                h.Class(
                  "ld d2 text-[clamp(2rem,4.6vw,3.25rem)] font-extrabold tracking-[-0.03em] leading-[1.08] max-w-[52rem] text-balance"
                ),
              ],
              [
                t("Your table, your game,"),
                " ",
                h.span(
                  [h.Class("text-primary-hover dark:text-primary")],
                  [t("one link")]
                ),
                ".",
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
                  'You run an Encounter, send friends the link, and they click "I\'m in". You see right away who is coming and how many seats are left.'
                ),
              ]
            ),
            h.div(
              [
                h.Class(
                  "ld d4 mt-[2.2rem] flex flex-wrap items-center gap-4 max-[26rem]:*:w-full"
                ),
              ],
              model.encountersEnabled
                ? [
                    h.a(
                      [
                        h.Class("btn btn-primary"),
                        h.Href("/encounters/create/"),
                      ],
                      [t("Run an Encounter")]
                    ),
                  ]
                : []
            ),
            h.p(
              [h.Class("ld d5 mt-[1.6rem] text-[0.95rem]")],
              [
                h.a(
                  [
                    h.Class(
                      "text-foreground-muted font-medium underline underline-offset-[3px] decoration-border hover:text-foreground"
                    ),
                    h.Href("#g-conventions-heading"),
                  ],
                  [t("Browse events")]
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
          "hidden group-has-[#aud-gracz:checked]/aud:block pt-[clamp(2.5rem,6vh,4.5rem)] pb-[clamp(3.5rem,8vh,6rem)]"
        ),
        h.AriaLabelledBy("g-feed-heading"),
      ],
      [
        h.div(
          [
            h.Class(
              "max-w-7xl mx-auto px-4 md:px-6 lg:px-8 grid grid-cols-[minmax(0,6fr)_minmax(0,5fr)] gap-12 items-center max-[900px]:grid-cols-1 max-[900px]:gap-8"
            ),
          ],
          [
            h.div(
              [],
              [
                h.p(
                  [
                    h.Class(
                      "reveal text-[0.78rem] font-bold tracking-[0.11em] uppercase text-foreground-muted mb-3"
                    ),
                  ],
                  [t("Open Encounters")]
                ),
                h.h2(
                  [
                    h.Id("g-feed-heading"),
                    h.Class(
                      "reveal text-[clamp(1.6rem,3.4vw,2.3rem)] font-extrabold tracking-[-0.02em] leading-[1.12] max-w-[24ch]"
                    ),
                  ],
                  [t("Somewhere here a board is already being laid out")]
                ),
                h.p(
                  [
                    h.Class(
                      "reveal mt-4 text-[1.05rem] text-foreground-secondary max-w-[34rem]"
                    ),
                  ],
                  [
                    t(
                      'Some Encounters are open to everyone. You browse the list, pick a table, and click "I\'m in". The rest is just playing.'
                    ),
                  ]
                ),
                h.p(
                  [h.Class("reveal mt-[1.6rem] text-[0.95rem]")],
                  [
                    h.a(
                      [
                        h.Class(
                          "text-foreground-muted font-medium underline underline-offset-[3px] decoration-border hover:text-foreground"
                        ),
                        h.Href("/"),
                      ],
                      [t("See open Encounters on the events page")]
                    ),
                  ]
                ),
              ]
            ),
            h.div(
              [
                h.Class(
                  "max-w-[420px] justify-self-end w-full max-[900px]:justify-self-start"
                ),
              ],
              model.encounters.length > 0
                ? [
                    h.div(
                      [h.Class("flex justify-between items-baseline mb-3")],
                      [
                        h.span(
                          [
                            h.Class(
                              "text-[0.7rem] font-semibold tracking-[0.1em] uppercase text-foreground-muted"
                            ),
                          ],
                          [t("Open Encounters")]
                        ),
                      ]
                    ),
                    h.div(
                      [h.Class("grid gap-3")],
                      encounterCards(model, context, h)
                    ),
                  ]
                : [
                    h.span(
                      [h.Class("sr-only")],
                      [
                        t(
                          'Animation: someone runs a new open Encounter, "Avalon on Friday night", which appears at the top of the list, and the number of people enrolled grows from one to three.'
                        ),
                      ]
                    ),
                    h.div(
                      [
                        h.Class("flex justify-between items-baseline mb-3"),
                        h.AriaHidden(true),
                      ],
                      [
                        h.span(
                          [
                            h.Class(
                              "text-[0.7rem] font-semibold tracking-[0.1em] uppercase text-foreground-muted"
                            ),
                          ],
                          [t("Open Encounters")]
                        ),
                        " ",
                        h.span(
                          [h.Class("text-[0.72rem] text-foreground-muted")],
                          ["zagrajmy.net/encounters"]
                        ),
                      ]
                    ),
                    h.div(
                      [h.Class("g-slot"), h.AriaHidden(true)],
                      [
                        h.div(
                          [],
                          [
                            h.article(
                              [h.Class("g-new card px-[1.1rem] py-4 mb-3")],
                              [
                                h.h3(
                                  [h.Class(cardHeading)],
                                  [t("Avalon on Friday night")]
                                ),
                                h.p(
                                  [h.Class(iconRow)],
                                  [
                                    h.svg(
                                      [
                                        h.Class(rowIcon),
                                        h.ViewBox("0 0 24 24"),
                                        h.Fill("none"),
                                        h.Stroke("currentColor"),
                                        h.StrokeWidth("2"),
                                        h.StrokeLinecap("round"),
                                      ],
                                      [
                                        h.rect([
                                          h.X("4"),
                                          h.Y("4"),
                                          h.Width("16"),
                                          h.Height("16"),
                                          h.Rx("3"),
                                        ]),
                                        h.circle([
                                          h.Cx("9"),
                                          h.Cy("9"),
                                          h.R("1.3"),
                                          h.Fill("currentColor"),
                                          h.Stroke("none"),
                                        ]),
                                        h.circle([
                                          h.Cx("12"),
                                          h.Cy("12"),
                                          h.R("1.3"),
                                          h.Fill("currentColor"),
                                          h.Stroke("none"),
                                        ]),
                                        h.circle([
                                          h.Cx("15"),
                                          h.Cy("15"),
                                          h.R("1.3"),
                                          h.Fill("currentColor"),
                                          h.Stroke("none"),
                                        ]),
                                      ]
                                    ),
                                    t("The Resistance: Avalon"),
                                  ]
                                ),
                                h.p(
                                  [h.Class(iconRow)],
                                  [
                                    h.svg(
                                      [
                                        h.Class(rowIcon),
                                        h.ViewBox("0 0 24 24"),
                                        h.Fill("none"),
                                        h.Stroke("currentColor"),
                                        h.StrokeWidth("2"),
                                        h.StrokeLinecap("round"),
                                      ],
                                      [
                                        h.circle([
                                          h.Cx("12"),
                                          h.Cy("12"),
                                          h.R("9"),
                                        ]),
                                        h.path([h.D("M12 7v5l3 2")]),
                                      ]
                                    ),
                                    t("Friday, 20:30"),
                                  ]
                                ),
                                h.p(
                                  [h.Class(iconRow)],
                                  [
                                    h.svg(
                                      [
                                        h.Class(rowIcon),
                                        h.ViewBox("0 0 24 24"),
                                        h.Fill("none"),
                                        h.Stroke("currentColor"),
                                        h.StrokeWidth("2"),
                                        h.StrokeLinecap("round"),
                                      ],
                                      [
                                        h.path([
                                          h.D(
                                            "M12 21s-6-5-6-10a6 6 0 1 1 12 0c0 5-6 10-6 10z"
                                          ),
                                        ]),
                                        h.circle([
                                          h.Cx("12"),
                                          h.Cy("11"),
                                          h.R("2"),
                                        ]),
                                      ]
                                    ),
                                    t("at Marek's, Mokotów"),
                                  ]
                                ),
                                h.div(
                                  [h.Class(cardFooter)],
                                  [
                                    h.span(
                                      [h.Class("flex -space-x-[7px]")],
                                      [
                                        h.span(
                                          [
                                            h.Class(
                                              "w-6 h-6 rounded-full border-2 border-bg-secondary grid place-items-center text-[0.56rem] font-bold bg-[#f2e3d0] text-[#7a4d1d]"
                                            ),
                                          ],
                                          ["MK"]
                                        ),
                                        " ",
                                        h.span(
                                          [
                                            h.Class(
                                              "g-a2 w-6 h-6 rounded-full border-2 border-bg-secondary grid place-items-center text-[0.56rem] font-bold bg-[#e6d7f2] text-[#5b3a7e]"
                                            ),
                                          ],
                                          ["AN"]
                                        ),
                                        " ",
                                        h.span(
                                          [
                                            h.Class(
                                              "g-a3 w-6 h-6 rounded-full border-2 border-bg-secondary grid place-items-center text-[0.56rem] font-bold bg-[#f0d9e2] text-[#803a58]"
                                            ),
                                          ],
                                          ["JB"]
                                        ),
                                      ]
                                    ),
                                    " ",
                                    h.span(
                                      [h.Class(seatCount)],
                                      [
                                        h.svg(
                                          [
                                            h.Class("w-[15px] h-[15px]"),
                                            h.ViewBox("0 0 24 24"),
                                            h.Fill("none"),
                                            h.Stroke("currentColor"),
                                            h.StrokeWidth("2"),
                                            h.StrokeLinecap("round"),
                                          ],
                                          [
                                            h.circle([
                                              h.Cx("9"),
                                              h.Cy("8"),
                                              h.R("3"),
                                            ]),
                                            h.path([
                                              h.D(
                                                "M4 20c0-3 2.2-5 5-5s5 2 5 5"
                                              ),
                                            ]),
                                            h.circle([
                                              h.Cx("17"),
                                              h.Cy("9"),
                                              h.R("2.5"),
                                            ]),
                                            h.path([
                                              h.D(
                                                "M16 15.2c.3-.1.7-.2 1-.2 2.2 0 4 1.7 4 4"
                                              ),
                                            ]),
                                          ]
                                        ),
                                        h.span(
                                          [
                                            h.Class(
                                              "h-[1.25em] overflow-hidden leading-[1.25]"
                                            ),
                                          ],
                                          [
                                            h.span(
                                              [h.Class("g-tickstrip")],
                                              [
                                                h.span([], ["1/4"]),
                                                h.span([], ["2/4"]),
                                                h.span([], ["3/4"]),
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
                    h.article(
                      [h.Class("card px-[1.1rem] py-4 mb-3")],
                      [
                        h.h3([h.Class(cardHeading)], [t("Root for four")]),
                        h.p(
                          [h.Class(iconRow)],
                          [
                            h.svg(
                              [
                                h.Class(rowIcon),
                                h.ViewBox("0 0 24 24"),
                                h.Fill("none"),
                                h.Stroke("currentColor"),
                                h.StrokeWidth("2"),
                                h.StrokeLinecap("round"),
                                h.AriaHidden(true),
                              ],
                              [
                                h.rect([
                                  h.X("4"),
                                  h.Y("4"),
                                  h.Width("16"),
                                  h.Height("16"),
                                  h.Rx("3"),
                                ]),
                                h.circle([
                                  h.Cx("9"),
                                  h.Cy("9"),
                                  h.R("1.3"),
                                  h.Fill("currentColor"),
                                  h.Stroke("none"),
                                ]),
                                h.circle([
                                  h.Cx("12"),
                                  h.Cy("12"),
                                  h.R("1.3"),
                                  h.Fill("currentColor"),
                                  h.Stroke("none"),
                                ]),
                                h.circle([
                                  h.Cx("15"),
                                  h.Cy("15"),
                                  h.R("1.3"),
                                  h.Fill("currentColor"),
                                  h.Stroke("none"),
                                ]),
                              ]
                            ),
                            "Root",
                          ]
                        ),
                        h.p(
                          [h.Class(iconRow)],
                          [
                            h.svg(
                              [
                                h.Class(rowIcon),
                                h.ViewBox("0 0 24 24"),
                                h.Fill("none"),
                                h.Stroke("currentColor"),
                                h.StrokeWidth("2"),
                                h.StrokeLinecap("round"),
                                h.AriaHidden(true),
                              ],
                              [
                                h.circle([h.Cx("12"), h.Cy("12"), h.R("9")]),
                                h.path([h.D("M12 7v5l3 2")]),
                              ]
                            ),
                            t("Wednesday, 18:00"),
                          ]
                        ),
                        h.p(
                          [h.Class(iconRow)],
                          [
                            h.svg(
                              [
                                h.Class(rowIcon),
                                h.ViewBox("0 0 24 24"),
                                h.Fill("none"),
                                h.Stroke("currentColor"),
                                h.StrokeWidth("2"),
                                h.StrokeLinecap("round"),
                                h.AriaHidden(true),
                              ],
                              [
                                h.path([
                                  h.D(
                                    "M12 21s-6-5-6-10a6 6 0 1 1 12 0c0 5-6 10-6 10z"
                                  ),
                                ]),
                                h.circle([h.Cx("12"), h.Cy("11"), h.R("2")]),
                              ]
                            ),
                            t("Planszówkarnia, the big table"),
                          ]
                        ),
                        h.div(
                          [h.Class(cardFooter)],
                          [
                            h.span(
                              [
                                h.Class("flex -space-x-[7px]"),
                                h.AriaHidden(true),
                              ],
                              [
                                h.span(
                                  [
                                    h.Class(
                                      "w-6 h-6 rounded-full border-2 border-bg-secondary grid place-items-center text-[0.56rem] font-bold bg-[#d5e8f2] text-[#2b5a75]"
                                    ),
                                  ],
                                  ["PK"]
                                ),
                                " ",
                                h.span(
                                  [
                                    h.Class(
                                      "w-6 h-6 rounded-full border-2 border-bg-secondary grid place-items-center text-[0.56rem] font-bold bg-[#d9f0dd] text-[#2d6a3f]"
                                    ),
                                  ],
                                  ["RA"]
                                ),
                                " ",
                                h.span(
                                  [
                                    h.Class(
                                      "w-6 h-6 rounded-full border-2 border-bg-secondary grid place-items-center text-[0.56rem] font-bold bg-[#e6d7f2] text-[#5b3a7e]"
                                    ),
                                  ],
                                  ["OW"]
                                ),
                              ]
                            ),
                            " ",
                            h.span(
                              [h.Class(seatCount)],
                              [
                                h.svg(
                                  [
                                    h.Class("w-[15px] h-[15px]"),
                                    h.ViewBox("0 0 24 24"),
                                    h.Fill("none"),
                                    h.Stroke("currentColor"),
                                    h.StrokeWidth("2"),
                                    h.StrokeLinecap("round"),
                                    h.AriaHidden(true),
                                  ],
                                  [
                                    h.circle([h.Cx("9"), h.Cy("8"), h.R("3")]),
                                    h.path([
                                      h.D("M4 20c0-3 2.2-5 5-5s5 2 5 5"),
                                    ]),
                                    h.circle([
                                      h.Cx("17"),
                                      h.Cy("9"),
                                      h.R("2.5"),
                                    ]),
                                    h.path([
                                      h.D(
                                        "M16 15.2c.3-.1.7-.2 1-.2 2.2 0 4 1.7 4 4"
                                      ),
                                    ]),
                                  ]
                                ),
                                "3/4",
                              ]
                            ),
                          ]
                        ),
                      ]
                    ),
                    h.article(
                      [h.Class("card px-[1.1rem] py-4 mb-3")],
                      [
                        h.h3(
                          [h.Class(cardHeading)],
                          [t("The Witcher after dark")]
                        ),
                        h.p(
                          [h.Class(iconRow)],
                          [
                            h.svg(
                              [
                                h.Class(rowIcon),
                                h.ViewBox("0 0 24 24"),
                                h.Fill("none"),
                                h.Stroke("currentColor"),
                                h.StrokeWidth("2"),
                                h.StrokeLinecap("round"),
                                h.AriaHidden(true),
                              ],
                              [
                                h.rect([
                                  h.X("4"),
                                  h.Y("4"),
                                  h.Width("16"),
                                  h.Height("16"),
                                  h.Rx("3"),
                                ]),
                                h.circle([
                                  h.Cx("9"),
                                  h.Cy("9"),
                                  h.R("1.3"),
                                  h.Fill("currentColor"),
                                  h.Stroke("none"),
                                ]),
                                h.circle([
                                  h.Cx("12"),
                                  h.Cy("12"),
                                  h.R("1.3"),
                                  h.Fill("currentColor"),
                                  h.Stroke("none"),
                                ]),
                                h.circle([
                                  h.Cx("15"),
                                  h.Cy("15"),
                                  h.R("1.3"),
                                  h.Fill("currentColor"),
                                  h.Stroke("none"),
                                ]),
                              ]
                            ),
                            t("The Witcher TRPG, an RPG session"),
                          ]
                        ),
                        h.p(
                          [h.Class(iconRow)],
                          [
                            h.svg(
                              [
                                h.Class(rowIcon),
                                h.ViewBox("0 0 24 24"),
                                h.Fill("none"),
                                h.Stroke("currentColor"),
                                h.StrokeWidth("2"),
                                h.StrokeLinecap("round"),
                                h.AriaHidden(true),
                              ],
                              [
                                h.circle([h.Cx("12"), h.Cy("12"), h.R("9")]),
                                h.path([h.D("M12 7v5l3 2")]),
                              ]
                            ),
                            t("Saturday, 17:00"),
                          ]
                        ),
                        h.p(
                          [h.Class(iconRow)],
                          [
                            h.svg(
                              [
                                h.Class(rowIcon),
                                h.ViewBox("0 0 24 24"),
                                h.Fill("none"),
                                h.Stroke("currentColor"),
                                h.StrokeWidth("2"),
                                h.StrokeLinecap("round"),
                                h.AriaHidden(true),
                              ],
                              [
                                h.path([
                                  h.D(
                                    "M12 21s-6-5-6-10a6 6 0 1 1 12 0c0 5-6 10-6 10z"
                                  ),
                                ]),
                                h.circle([h.Cx("12"), h.Cy("11"), h.R("2")]),
                              ]
                            ),
                            t("Fantasy club, room B"),
                          ]
                        ),
                        h.div(
                          [h.Class(cardFooter)],
                          [
                            h.span(
                              [
                                h.Class("flex -space-x-[7px]"),
                                h.AriaHidden(true),
                              ],
                              [
                                h.span(
                                  [
                                    h.Class(
                                      "w-6 h-6 rounded-full border-2 border-bg-secondary grid place-items-center text-[0.56rem] font-bold bg-[#f0d9e2] text-[#803a58]"
                                    ),
                                  ],
                                  ["BK"]
                                ),
                                " ",
                                h.span(
                                  [
                                    h.Class(
                                      "w-6 h-6 rounded-full border-2 border-bg-secondary grid place-items-center text-[0.56rem] font-bold bg-[#f2e3d0] text-[#7a4d1d]"
                                    ),
                                  ],
                                  ["TS"]
                                ),
                              ]
                            ),
                            " ",
                            h.span(
                              [h.Class(seatCount)],
                              [
                                h.svg(
                                  [
                                    h.Class("w-[15px] h-[15px]"),
                                    h.ViewBox("0 0 24 24"),
                                    h.Fill("none"),
                                    h.Stroke("currentColor"),
                                    h.StrokeWidth("2"),
                                    h.StrokeLinecap("round"),
                                    h.AriaHidden(true),
                                  ],
                                  [
                                    h.circle([h.Cx("9"), h.Cy("8"), h.R("3")]),
                                    h.path([
                                      h.D("M4 20c0-3 2.2-5 5-5s5 2 5 5"),
                                    ]),
                                    h.circle([
                                      h.Cx("17"),
                                      h.Cy("9"),
                                      h.R("2.5"),
                                    ]),
                                    h.path([
                                      h.D(
                                        "M16 15.2c.3-.1.7-.2 1-.2 2.2 0 4 1.7 4 4"
                                      ),
                                    ]),
                                  ]
                                ),
                                "4/5",
                              ]
                            ),
                          ]
                        ),
                      ]
                    ),
                    h.article(
                      [h.Class("card px-[1.1rem] py-4")],
                      [
                        h.h3(
                          [h.Class(cardHeading)],
                          [t("Morning Terraforming")]
                        ),
                        h.p(
                          [h.Class(iconRow)],
                          [
                            h.svg(
                              [
                                h.Class(rowIcon),
                                h.ViewBox("0 0 24 24"),
                                h.Fill("none"),
                                h.Stroke("currentColor"),
                                h.StrokeWidth("2"),
                                h.StrokeLinecap("round"),
                                h.AriaHidden(true),
                              ],
                              [
                                h.rect([
                                  h.X("4"),
                                  h.Y("4"),
                                  h.Width("16"),
                                  h.Height("16"),
                                  h.Rx("3"),
                                ]),
                                h.circle([
                                  h.Cx("9"),
                                  h.Cy("9"),
                                  h.R("1.3"),
                                  h.Fill("currentColor"),
                                  h.Stroke("none"),
                                ]),
                                h.circle([
                                  h.Cx("12"),
                                  h.Cy("12"),
                                  h.R("1.3"),
                                  h.Fill("currentColor"),
                                  h.Stroke("none"),
                                ]),
                                h.circle([
                                  h.Cx("15"),
                                  h.Cy("15"),
                                  h.R("1.3"),
                                  h.Fill("currentColor"),
                                  h.Stroke("none"),
                                ]),
                              ]
                            ),
                            t("Terraforming Mars"),
                          ]
                        ),
                        h.p(
                          [h.Class(iconRow)],
                          [
                            h.svg(
                              [
                                h.Class(rowIcon),
                                h.ViewBox("0 0 24 24"),
                                h.Fill("none"),
                                h.Stroke("currentColor"),
                                h.StrokeWidth("2"),
                                h.StrokeLinecap("round"),
                                h.AriaHidden(true),
                              ],
                              [
                                h.circle([h.Cx("12"), h.Cy("12"), h.R("9")]),
                                h.path([h.D("M12 7v5l3 2")]),
                              ]
                            ),
                            t("Sunday, 10:00"),
                          ]
                        ),
                        h.p(
                          [h.Class(iconRow)],
                          [
                            h.svg(
                              [
                                h.Class(rowIcon),
                                h.ViewBox("0 0 24 24"),
                                h.Fill("none"),
                                h.Stroke("currentColor"),
                                h.StrokeWidth("2"),
                                h.StrokeLinecap("round"),
                                h.AriaHidden(true),
                              ],
                              [
                                h.path([
                                  h.D(
                                    "M12 21s-6-5-6-10a6 6 0 1 1 12 0c0 5-6 10-6 10z"
                                  ),
                                ]),
                                h.circle([h.Cx("12"), h.Cy("11"), h.R("2")]),
                              ]
                            ),
                            t("Pionek café"),
                          ]
                        ),
                        h.div(
                          [h.Class(cardFooter)],
                          [
                            h.span(
                              [
                                h.Class("flex -space-x-[7px]"),
                                h.AriaHidden(true),
                              ],
                              [
                                h.span(
                                  [
                                    h.Class(
                                      "w-6 h-6 rounded-full border-2 border-bg-secondary grid place-items-center text-[0.56rem] font-bold bg-[#d9f0dd] text-[#2d6a3f]"
                                    ),
                                  ],
                                  ["KL"]
                                ),
                                " ",
                                h.span(
                                  [
                                    h.Class(
                                      "w-6 h-6 rounded-full border-2 border-bg-secondary grid place-items-center text-[0.56rem] font-bold bg-[#d5e8f2] text-[#2b5a75]"
                                    ),
                                  ],
                                  ["MW"]
                                ),
                              ]
                            ),
                            " ",
                            h.span(
                              [h.Class(seatCount)],
                              [
                                h.svg(
                                  [
                                    h.Class("w-[15px] h-[15px]"),
                                    h.ViewBox("0 0 24 24"),
                                    h.Fill("none"),
                                    h.Stroke("currentColor"),
                                    h.StrokeWidth("2"),
                                    h.StrokeLinecap("round"),
                                    h.AriaHidden(true),
                                  ],
                                  [
                                    h.circle([h.Cx("9"), h.Cy("8"), h.R("3")]),
                                    h.path([
                                      h.D("M4 20c0-3 2.2-5 5-5s5 2 5 5"),
                                    ]),
                                    h.circle([
                                      h.Cx("17"),
                                      h.Cy("9"),
                                      h.R("2.5"),
                                    ]),
                                    h.path([
                                      h.D(
                                        "M16 15.2c.3-.1.7-.2 1-.2 2.2 0 4 1.7 4 4"
                                      ),
                                    ]),
                                  ]
                                ),
                                "2/5",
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
    ...encounterPage(model, context, h),
    h.section(
      [
        h.Class("hidden group-has-[#aud-gracz:checked]/aud:block pt-16 pb-4"),
        h.AriaLabelledBy("g-final-heading"),
      ],
      [
        h.div(
          [h.Class("max-w-7xl mx-auto px-4 md:px-6 lg:px-8")],
          [
            h.div(
              [
                h.Class(
                  "reveal bg-warm-900 text-warm-50 rounded-3xl px-8 py-14 text-center [&_:focus-visible]:outline-[#fdfcfb] print:bg-transparent print:border print:border-border print:text-foreground"
                ),
              ],
              [
                h.h2(
                  [
                    h.Id("g-final-heading"),
                    h.Class(
                      "text-[clamp(1.6rem,3.4vw,2.3rem)] font-extrabold tracking-[-0.02em] leading-[1.12] text-warm-50 print:text-foreground"
                    ),
                  ],
                  [t("Who is laying out a board today?")]
                ),
                h.p(
                  [
                    h.Class(
                      "mt-4 mx-auto max-w-[34rem] text-warm-400 text-[1.05rem] print:text-foreground-secondary"
                    ),
                  ],
                  [
                    t(
                      "Run an Encounter and send friends the link. It will take you less time than setting up the board."
                    ),
                  ]
                ),
                h.div(
                  [
                    h.Class(
                      "mt-[2.2rem] flex flex-wrap items-center justify-center gap-4 max-[26rem]:*:w-full"
                    ),
                  ],
                  model.encountersEnabled
                    ? [
                        h.a(
                          [
                            h.Class(
                              "btn btn-primary [--shade:rgba(0,0,0,0.5)]"
                            ),
                            h.Href("/encounters/create/"),
                          ],
                          [t("Run an Encounter")]
                        ),
                      ]
                    : [
                        h.a(
                          [
                            h.Class(
                              "btn btn-primary [--shade:rgba(0,0,0,0.5)]"
                            ),
                            h.Href("#g-conventions-heading"),
                          ],
                          [t("Browse events")]
                        ),
                      ]
                ),
                h.p(
                  [
                    h.Class(
                      "mt-4 mx-auto max-w-[34rem] text-warm-400 text-[1.05rem] print:hidden"
                    ),
                  ],
                  [
                    t("Organizing a conference or a meetup?"),
                    " ",
                    h.a(
                      [
                        h.Href("#"),
                        h.Class(
                          "font-semibold underline underline-offset-[3px] cursor-pointer hover:text-warm-50"
                        ),
                      ],
                      [t("See the organizer page")]
                    ),
                    ".",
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
        h.Class("hidden group-has-[#aud-gracz:checked]/aud:block pt-12 pb-16"),
        h.AriaLabelledBy("g-conventions-heading"),
      ],
      [
        h.div(
          [h.Class("max-w-7xl mx-auto px-4 md:px-6 lg:px-8")],
          [
            h.p(
              [
                h.Class(
                  "reveal text-[0.78rem] font-bold tracking-[0.11em] uppercase text-foreground-muted mb-3"
                ),
              ],
              [t("Conventions")]
            ),
            h.h2(
              [
                h.Id("g-conventions-heading"),
                h.Class(
                  "reveal text-[clamp(1.6rem,3.4vw,2.3rem)] font-extrabold tracking-[-0.02em] leading-[1.12] max-w-[24ch]"
                ),
              ],
              [t("Enrollment and the programme in one place")]
            ),
            h.p(
              [
                h.Class(
                  "reveal mt-4 text-[1.05rem] text-foreground-secondary max-w-[38rem]"
                ),
              ],
              [
                t(
                  "Zagrajmy runs the programme of real conventions: you browse the schedule, enroll in programme items, and see free seats live."
                ),
              ]
            ),
            h.div([h.Class("reveal mt-6")], [conventionCards(model, h)]),
          ]
        ),
      ]
    ),
  ];
};
