import type { HtmlBuilder } from "foldkit/html";

import type { LandingMessage } from "../../client/landing/message.js";
import type { LandingModel } from "../../client/landing/model.js";
import type { PageContext } from "../page-context.js";

type H = HtmlBuilder<LandingMessage>;

const infoTile =
  "bg-bg-tertiary rounded-xl px-[0.8rem] py-[0.7rem] flex gap-[0.6rem] items-start";

const infoTileIcon = "w-4 h-4 flex-none text-primary mt-[0.15rem]";

const infoTileLabel =
  "text-[0.62rem] font-semibold tracking-[0.1em] uppercase text-foreground-muted";

const infoTileValue = "text-[0.88rem] font-semibold mt-[0.1rem]";

const participantRow =
  "flex items-center gap-[0.6rem] bg-bg-tertiary rounded-[0.6rem] px-[0.6rem] py-[0.4rem] text-[0.88rem] font-medium";

const countdownDigit =
  "text-[1.45rem] font-bold tabular-nums leading-none h-[1em] overflow-hidden";

const countdownUnit =
  "text-[0.62rem] font-semibold text-foreground-muted mt-[0.3rem]";

export const encounterPage = (
  model: LandingModel,
  context: PageContext,
  h: H
) => {
  const { t, tc } = context.translator;

  return [
    h.section(
      [
        h.Class(
          "hidden group-has-[#aud-gracz:checked]/aud:block bg-background text-foreground px-5 py-[4.5rem] max-[620px]:px-4 max-[620px]:py-12"
        ),
        h.AriaLabelledBy("e1-heading"),
      ],
      [
        h.div(
          [
            h.Class(
              "max-w-[1080px] mx-auto grid grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-12 items-center max-[900px]:grid-cols-1 max-[900px]:gap-8"
            ),
          ],
          [
            h.div(
              [],
              [
                h.p(
                  [
                    h.Class(
                      "text-[0.8rem] font-semibold tracking-[0.12em] uppercase text-primary"
                    ),
                  ],
                  [t("The Encounter page")]
                ),
                h.h2(
                  [
                    h.Class(
                      "text-[clamp(1.7rem,3.5vw,2.4rem)] font-extrabold leading-[1.12] tracking-[-0.02em] mt-3 mb-4"
                    ),
                    h.Id("e1-heading"),
                  ],
                  [t("One page instead of twenty messages")]
                ),
                h.p(
                  [
                    h.Class(
                      "text-[1.05rem] leading-[1.6] text-foreground-secondary"
                    ),
                  ],
                  [
                    t(
                      "Every Encounter gets its own page: game, time, place, the participant list, and free seats in one view. The same link works as a QR code, and the countdown shows how much time is left until the game."
                    ),
                  ]
                ),
              ]
            ),
            h.div(
              [
                h.Class(
                  "grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-4 items-start max-[620px]:grid-cols-1"
                ),
              ],
              [
                h.span(
                  [h.Class("sr-only")],
                  [
                    t(
                      "A preview of an encounter page: Brass: Birmingham on Thursday, with tiles with the game, time, place, and free seats, a participant list, a countdown of 2 days, 7 hours and 58 minutes left until the encounter, and a link to share."
                    ),
                  ]
                ),
                h.div(
                  [h.Class("card p-5"), h.AriaHidden(true)],
                  [
                    h.p(
                      [
                        h.Class(
                          "italic text-[0.85rem] text-foreground-secondary"
                        ),
                      ],
                      [t("Piotrek invites you to an encounter")]
                    ),
                    h.h3(
                      [
                        h.Class(
                          "text-[1.3rem] font-bold tracking-[-0.01em] mt-[0.35rem] mb-4"
                        ),
                      ],
                      [t("Brass: Birmingham on Thursday")]
                    ),
                    h.div(
                      [
                        h.Class(
                          "grid grid-cols-2 gap-[0.6rem] max-[410px]:grid-cols-1"
                        ),
                      ],
                      [
                        h.div(
                          [h.Class(infoTile)],
                          [
                            h.svg(
                              [
                                h.Class(infoTileIcon),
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
                            h.div(
                              [],
                              [
                                h.div([h.Class(infoTileLabel)], [t("Game")]),
                                h.div(
                                  [h.Class(infoTileValue)],
                                  ["Brass: Birmingham"]
                                ),
                              ]
                            ),
                          ]
                        ),
                        h.div(
                          [h.Class(infoTile)],
                          [
                            h.svg(
                              [
                                h.Class(infoTileIcon),
                                h.ViewBox("0 0 24 24"),
                                h.Fill("none"),
                                h.Stroke("currentColor"),
                                h.StrokeWidth("2"),
                                h.StrokeLinecap("round"),
                                h.AriaHidden(true),
                              ],
                              [
                                h.rect([
                                  h.X("3"),
                                  h.Y("5"),
                                  h.Width("18"),
                                  h.Height("16"),
                                  h.Rx("2"),
                                ]),
                                h.path([h.D("M8 3v4M16 3v4M3 10h18")]),
                              ]
                            ),
                            h.div(
                              [],
                              [
                                h.div([h.Class(infoTileLabel)], [t("When")]),
                                h.div(
                                  [h.Class(infoTileValue)],
                                  [t("Thu, 9 July, 18:30")]
                                ),
                              ]
                            ),
                          ]
                        ),
                        h.div(
                          [h.Class(infoTile)],
                          [
                            h.svg(
                              [
                                h.Class(infoTileIcon),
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
                            h.div(
                              [],
                              [
                                h.div([h.Class(infoTileLabel)], [t("Where")]),
                                h.div(
                                  [h.Class(infoTileValue)],
                                  [t("Kostka café, table 4")]
                                ),
                              ]
                            ),
                          ]
                        ),
                        h.div(
                          [h.Class(infoTile)],
                          [
                            h.svg(
                              [
                                h.Class(infoTileIcon),
                                h.ViewBox("0 0 24 24"),
                                h.Fill("none"),
                                h.Stroke("currentColor"),
                                h.StrokeWidth("2"),
                                h.StrokeLinecap("round"),
                                h.AriaHidden(true),
                              ],
                              [
                                h.circle([h.Cx("9"), h.Cy("8"), h.R("3")]),
                                h.path([h.D("M4 20c0-3 2.2-5 5-5s5 2 5 5")]),
                                h.circle([h.Cx("17"), h.Cy("9"), h.R("2.5")]),
                                h.path([
                                  h.D(
                                    "M16 15.2c.3-.1.7-.2 1-.2 2.2 0 4 1.7 4 4"
                                  ),
                                ]),
                              ]
                            ),
                            h.div(
                              [],
                              [
                                h.div([h.Class(infoTileLabel)], [t("Seats")]),
                                h.div(
                                  [h.Class(infoTileValue)],
                                  [t("2 seats left")]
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
                          "mt-4 pt-4 border-t border-border flex gap-[0.9rem] items-center flex-wrap"
                        ),
                      ],
                      [
                        h.span(
                          [
                            h.Class(
                              "inline-flex items-center gap-[0.45rem] bg-bg-tertiary border border-border rounded-full px-[0.9rem] py-[0.45rem] text-[0.85rem] font-semibold text-foreground-secondary"
                            ),
                          ],
                          [
                            h.svg(
                              [
                                h.Class("w-3.5 h-3.5 text-secondary"),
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
                                    "M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1.5 1.5"
                                  ),
                                ]),
                                h.path([
                                  h.D(
                                    "M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1.5-1.5"
                                  ),
                                ]),
                              ]
                            ),
                            "zagrajmy.net/e/BRASS1",
                          ]
                        ),
                        h.svg(
                          [
                            h.Class(
                              "block w-[74px] h-[74px] flex-none bg-white border border-border rounded-lg p-[7px] box-border [&_path]:fill-warm-800"
                            ),
                            h.ViewBox("0 0 60 60"),
                            h.AriaHidden(true),
                          ],
                          [
                            h.path([
                              h.Attribute("fill-rule", "evenodd"),
                              h.D("M0 0h15v15H0Zm4 4v7h7V4Z"),
                            ]),
                            h.path([
                              h.Attribute("fill-rule", "evenodd"),
                              h.Attribute("transform", "translate(45 0)"),
                              h.D("M0 0h15v15H0Zm4 4v7h7V4Z"),
                            ]),
                            h.path([
                              h.Attribute("fill-rule", "evenodd"),
                              h.Attribute("transform", "translate(0 45)"),
                              h.D("M0 0h15v15H0Zm4 4v7h7V4Z"),
                            ]),
                            h.path([
                              h.D(
                                "M5 5h5v5H5ZM50 5h5v5h-5ZM5 50h5v5H5ZM25 0h5v5h-5ZM35 0h5v5h-5ZM20 5h5v5h-5ZM35 10h5v5h-5ZM25 15h5v5h-5ZM0 20h5v5H0ZM10 20h5v5h-5ZM30 20h5v5h-5ZM45 20h5v5h-5ZM55 20h5v5h-5ZM5 25h5v5H5ZM20 25h5v5h-5ZM40 25h5v5h-5ZM0 30h5v5H0ZM15 30h5v5h-5ZM30 30h5v5h-5ZM50 30h5v5h-5ZM10 35h5v5h-5ZM25 35h5v5h-5ZM45 35h5v5h-5ZM55 35h5v5h-5ZM25 45h5v5h-5ZM35 45h5v5h-5ZM50 45h5v5h-5ZM30 50h5v5h-5ZM45 55h5v5h-5ZM55 50h5v5h-5Z"
                              ),
                            ]),
                          ]
                        ),
                        h.span(
                          [
                            h.Class(
                              "text-[0.72rem] text-foreground-muted basis-full"
                            ),
                          ],
                          [
                            t(
                              "The same link works as a QR code: just show your screen."
                            ),
                          ]
                        ),
                      ]
                    ),
                  ]
                ),
                h.div(
                  [h.Class("grid gap-3"), h.AriaHidden(true)],
                  [
                    h.span([h.Class("btn btn-primary w-full")], [t("I'm in!")]),
                    h.div(
                      [h.Class("card p-5")],
                      [
                        h.p(
                          [
                            h.Class(
                              "text-[0.66rem] font-semibold tracking-[0.1em] uppercase text-foreground-muted mb-[0.6rem]"
                            ),
                          ],
                          [t("Participants"), " (3)"]
                        ),
                        h.div(
                          [h.Class("grid gap-[0.4rem]")],
                          [
                            h.div(
                              [h.Class(participantRow)],
                              [
                                h.span(
                                  [
                                    h.Class(
                                      "w-[26px] h-[26px] flex-none rounded-full border border-white grid place-items-center text-[0.62rem] font-bold tracking-[0.02em] bg-[#e6d7f2] text-[#5b3a7e]"
                                    ),
                                  ],
                                  ["AN"]
                                ),
                                "Ala Nowak",
                              ]
                            ),
                            h.div(
                              [h.Class(participantRow)],
                              [
                                h.span(
                                  [
                                    h.Class(
                                      "w-[26px] h-[26px] flex-none rounded-full border border-white grid place-items-center text-[0.62rem] font-bold tracking-[0.02em] bg-[#d5e8f2] text-[#2b5a75]"
                                    ),
                                  ],
                                  ["OW"]
                                ),
                                "Ola Wiśniewska",
                              ]
                            ),
                            h.div(
                              [h.Class(participantRow)],
                              [
                                h.span(
                                  [
                                    h.Class(
                                      "w-[26px] h-[26px] flex-none rounded-full border border-white grid place-items-center text-[0.62rem] font-bold tracking-[0.02em] bg-[#d9f0dd] text-[#2d6a3f]"
                                    ),
                                  ],
                                  ["RA"]
                                ),
                                "Radowit",
                              ]
                            ),
                          ]
                        ),
                      ]
                    ),
                    h.div(
                      [h.Class("card p-5 text-center")],
                      [
                        h.p(
                          [
                            h.Class(
                              "text-[0.66rem] font-semibold tracking-[0.1em] uppercase text-foreground-muted mb-[0.2rem]"
                            ),
                          ],
                          [t("Time left until the encounter")]
                        ),
                        h.div(
                          [h.Class("flex justify-center gap-4 mt-[0.35rem]")],
                          [
                            h.div(
                              [h.Class("min-w-[2.2rem]")],
                              [
                                h.div([h.Class(countdownDigit)], ["02"]),
                                h.div(
                                  [h.Class(countdownUnit)],
                                  [tc("countdown days", "D")]
                                ),
                              ]
                            ),
                            h.div(
                              [h.Class("min-w-[2.2rem]")],
                              [
                                h.div([h.Class(countdownDigit)], ["07"]),
                                h.div(
                                  [h.Class(countdownUnit)],
                                  [tc("countdown hours", "H")]
                                ),
                              ]
                            ),
                            h.div(
                              [h.Class("min-w-[2.2rem]")],
                              [
                                h.div([h.Class(countdownDigit)], ["58"]),
                                h.div(
                                  [h.Class(countdownUnit)],
                                  [tc("countdown minutes", "M")]
                                ),
                              ]
                            ),
                            h.div(
                              [h.Class("min-w-[2.2rem]")],
                              [
                                h.div(
                                  [h.Class(countdownDigit)],
                                  [
                                    h.span(
                                      [h.Class("e1-tickstrip")],
                                      [
                                        h.span([], ["42"]),
                                        h.span([], ["41"]),
                                        h.span([], ["40"]),
                                        h.span([], ["39"]),
                                        h.span([], ["38"]),
                                        h.span([], ["37"]),
                                        h.span([], ["36"]),
                                        h.span([], ["35"]),
                                        h.span([], ["34"]),
                                        h.span([], ["33"]),
                                        h.span([], ["42"]),
                                      ]
                                    ),
                                  ]
                                ),
                                h.div(
                                  [h.Class(countdownUnit)],
                                  [tc("countdown seconds", "S")]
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
      ]
    ),
  ];
};
