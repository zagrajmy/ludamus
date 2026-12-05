import type { HtmlBuilder } from "foldkit/html";

import { LandingMessage } from "../../client/landing/message.js";
import type { LandingModel } from "../../client/landing/model.js";
import type { PageContext } from "../page-context.js";
import { actForKey } from "./act-keys.js";

type H = HtmlBuilder<LandingMessage>;

const neutralPill =
  "inline-flex items-center gap-[0.5em] text-[0.72em] font-semibold px-[0.9em] py-[0.25em] rounded-full border whitespace-nowrap shrink-0 border-border bg-bg-secondary text-foreground-secondary";

const acceptedBadge =
  "hidden group-has-[#k2:checked]/krok:inline-flex mt-auto self-end translate-x-[calc(0.58em_-_1px)] translate-y-[calc(0.42em_-_1px)] text-[0.6em] font-bold tracking-[0.04em] uppercase px-[0.83em] h-[2em] items-center text-box-trim-both rounded-full border whitespace-nowrap bg-success-bg text-success-text border-success-light";

const chipAuthor = "ca text-[0.66em] font-medium text-foreground-muted";

const actHeading = "font-bold text-[1.05rem] tracking-[-0.01em]";

const actNumber = "text-primary-hover tabular-nums mr-[0.4rem]";

const actBody = "mt-[0.35rem] text-foreground-secondary text-[0.98rem]";

export const scena = (model: LandingModel, context: PageContext, h: H) => {
  const { t, tc } = context.translator;

  return [
    h.section(
      [
        h.Class(
          "pt-[clamp(2.5rem,6vh,4.5rem)] pb-[clamp(3.5rem,8vh,6rem)] group-has-[#aud-gracz:checked]/aud:hidden"
        ),
        h.Id("scena"),
        h.AriaLabelledBy("scena-heading"),
        h.OnKeyDownPreventDefault(actForKey),
      ],
      [
        h.div(
          [h.Class("max-w-7xl mx-auto px-4 md:px-6 lg:px-8")],
          [
            h.h2(
              [
                h.Id("scena-heading"),
                h.Class(
                  "reveal font-extrabold text-[clamp(1.8rem,4vw,2.9rem)] tracking-[-0.03em] leading-[1.08] max-w-[24ch]"
                ),
              ],
              [
                t(
                  "One event, six acts. The same programme cards play in every one."
                ),
              ]
            ),
            h.p(
              [
                h.Class(
                  "reveal mt-3 text-foreground-secondary max-w-[52ch] text-[1.05rem]"
                ),
              ],
              [
                t(
                  "Zagrajmy accompanies you from CFPs to printing the door cards, and online seat reservations during the event."
                ),
              ]
            ),
            h.fieldset(
              [h.Class("group/krok min-w-0")],
              [
                h.legend([h.Class("sr-only")], [t("Pick an act.")]),
                h.input([
                  h.Class("sr-only"),
                  h.Type("radio"),
                  h.Name("landing-krok"),
                  h.Id("k1"),
                  h.Checked(model.act === 1),
                  h.OnChange(() => LandingMessage.ChangedAct({ act: 1 })),
                ]),
                h.input([
                  h.Class("sr-only"),
                  h.Type("radio"),
                  h.Name("landing-krok"),
                  h.Id("k2"),
                  h.Checked(model.act === 2),
                  h.OnChange(() => LandingMessage.ChangedAct({ act: 2 })),
                ]),
                h.input([
                  h.Class("sr-only"),
                  h.Type("radio"),
                  h.Name("landing-krok"),
                  h.Id("k3"),
                  h.Checked(model.act === 3),
                  h.OnChange(() => LandingMessage.ChangedAct({ act: 3 })),
                ]),
                h.input([
                  h.Class("sr-only"),
                  h.Type("radio"),
                  h.Name("landing-krok"),
                  h.Id("k4"),
                  h.Checked(model.act === 4),
                  h.OnChange(() => LandingMessage.ChangedAct({ act: 4 })),
                ]),
                h.input([
                  h.Class("sr-only"),
                  h.Type("radio"),
                  h.Name("landing-krok"),
                  h.Id("k5"),
                  h.Checked(model.act === 5),
                  h.OnChange(() => LandingMessage.ChangedAct({ act: 5 })),
                ]),
                h.input([
                  h.Class("sr-only"),
                  h.Type("radio"),
                  h.Name("landing-krok"),
                  h.Id("k6"),
                  h.Checked(model.act === 6),
                  h.OnChange(() => LandingMessage.ChangedAct({ act: 6 })),
                ]),
                h.div(
                  [h.Class("sc")],
                  [
                    h.div(
                      [h.Class("ktabs")],
                      [
                        h.label(
                          [h.For("k1")],
                          [
                            h.b([], ["01"]),
                            " ",
                            h.span(
                              [h.Class("max-[42rem]:sr-only")],
                              [t("Proposals")]
                            ),
                          ]
                        ),
                        " ",
                        h.label(
                          [h.For("k2")],
                          [
                            h.b([], ["02"]),
                            " ",
                            h.span(
                              [h.Class("max-[42rem]:sr-only")],
                              [tc("landing walkthrough step", "Review")]
                            ),
                          ]
                        ),
                        " ",
                        h.label(
                          [h.For("k3")],
                          [
                            h.b([], ["03"]),
                            " ",
                            h.span(
                              [h.Class("max-[42rem]:sr-only")],
                              [t("Schedule")]
                            ),
                          ]
                        ),
                        " ",
                        h.label(
                          [h.For("k4")],
                          [
                            h.b([], ["04"]),
                            " ",
                            h.span(
                              [h.Class("max-[42rem]:sr-only")],
                              [tc("landing walkthrough step", "Publish")]
                            ),
                          ]
                        ),
                        " ",
                        h.label(
                          [h.For("k5")],
                          [
                            h.b([], ["05"]),
                            " ",
                            h.span(
                              [h.Class("max-[42rem]:sr-only")],
                              [t("Enrollment")]
                            ),
                          ]
                        ),
                        " ",
                        h.label(
                          [h.For("k6")],
                          [
                            h.b([], ["06"]),
                            " ",
                            h.span(
                              [h.Class("max-[42rem]:sr-only")],
                              [tc("landing walkthrough step", "Print")]
                            ),
                          ]
                        ),
                      ]
                    ),
                    h.div(
                      [
                        h.Class(
                          "mt-[1.1rem] overflow-x-auto rounded-[1.25rem]"
                        ),
                        h.Tabindex(0),
                        h.Role("group"),
                        h.AriaLabel(
                          t("The programme grid, scrollable sideways")
                        ),
                      ],
                      [
                        h.div(
                          [h.Class("stage")],
                          [
                            h.div(
                              [h.Class("ctx ctx1")],
                              [
                                h.span(
                                  [
                                    h.Class(
                                      "font-bold text-[0.95em] tracking-[-0.01em] max-[42rem]:hidden"
                                    ),
                                  ],
                                  [t("Proposal inbox")]
                                ),
                                " ",
                                h.span(
                                  [h.Class(neutralPill)],
                                  [t("a form with your own questions")]
                                ),
                                " ",
                                h.span(
                                  [h.Class(neutralPill)],
                                  [t("7 proposals")]
                                ),
                              ]
                            ),
                            h.div(
                              [h.Class("ctx ctx2")],
                              [
                                h.span(
                                  [
                                    h.Class(
                                      "font-bold text-[0.95em] tracking-[-0.01em] max-[42rem]:hidden"
                                    ),
                                  ],
                                  [t("Proposal review")]
                                ),
                                " ",
                                h.span(
                                  [
                                    h.Class(
                                      "inline-flex items-center gap-[0.5em] text-[0.72em] font-semibold px-[0.9em] py-[0.25em] rounded-full border whitespace-nowrap shrink-0 bg-success-bg border-success-light text-success-text"
                                    ),
                                  ],
                                  [t("5 accepted")]
                                ),
                                " ",
                                h.span(
                                  [
                                    h.Class(
                                      "inline-flex items-center gap-[0.5em] text-[0.72em] font-semibold px-[0.9em] py-[0.25em] rounded-full border whitespace-nowrap shrink-0 bg-warning-bg border-warning-light text-warning-text"
                                    ),
                                  ],
                                  [t("1 on hold")]
                                ),
                                " ",
                                h.span(
                                  [
                                    h.Class(
                                      "inline-flex items-center gap-[0.5em] text-[0.72em] font-semibold px-[0.9em] py-[0.25em] rounded-full border whitespace-nowrap shrink-0 bg-info-bg border-info-light text-info-text"
                                    ),
                                  ],
                                  [t("1 new")]
                                ),
                              ]
                            ),
                            h.div(
                              [h.Class("ctx ctx3")],
                              [
                                h.span(
                                  [
                                    h.Class(
                                      "font-bold text-[0.95em] max-[42rem]:text-[0.76em] tracking-[-0.01em] whitespace-nowrap"
                                    ),
                                  ],
                                  [t("Board Game Days 2026")]
                                ),
                                " ",
                                h.span(
                                  [h.Class(neutralPill)],
                                  [t("Saturday, 14 March")]
                                ),
                                " ",
                                h.span(
                                  [
                                    h.Class(
                                      "inline-flex items-center gap-[0.5em] text-[0.72em] font-semibold px-[0.9em] py-[0.25em] rounded-full border whitespace-nowrap shrink-0 bg-danger-bg border-danger-light text-danger-text"
                                    ),
                                  ],
                                  [t("1 room conflict")]
                                ),
                              ]
                            ),
                            h.div(
                              [h.Class("ctx ctx4")],
                              [
                                h.span(
                                  [
                                    h.Class(
                                      "text-[0.78em] font-semibold text-foreground-secondary bg-bg-secondary border border-border rounded-full px-[1.15em] py-[0.35em] tracking-[0.01em] whitespace-nowrap"
                                    ),
                                  ],
                                  [
                                    "zagrajmy.net/",
                                    h.b(
                                      [h.Class("text-foreground font-bold")],
                                      ["planszowkowe-dni-2026"]
                                    ),
                                  ]
                                ),
                                " ",
                                h.span(
                                  [
                                    h.Class(
                                      "inline-flex items-center gap-[0.5em] text-[0.72em] font-semibold px-[0.9em] py-[0.25em] rounded-full border whitespace-nowrap shrink-0 bg-success-bg border-success-light text-success-text"
                                    ),
                                  ],
                                  [tc("landing scena status", "Published")]
                                ),
                              ]
                            ),
                            h.div(
                              [h.Class("ctx ctx5")],
                              [
                                h.span(
                                  [
                                    h.Class(
                                      "text-[0.78em] font-semibold text-foreground-secondary bg-bg-secondary border border-border rounded-full px-[1.15em] py-[0.35em] tracking-[0.01em] whitespace-nowrap"
                                    ),
                                  ],
                                  [
                                    "zagrajmy.net/",
                                    h.b(
                                      [h.Class("text-foreground font-bold")],
                                      ["planszowkowe-dni-2026"]
                                    ),
                                  ]
                                ),
                                " ",
                                h.span(
                                  [
                                    h.Class(
                                      "inline-flex items-center gap-[0.5em] text-[0.72em] font-semibold px-[0.9em] py-[0.25em] rounded-full border whitespace-nowrap shrink-0 bg-secondary-light border-secondary-light text-secondary-hover"
                                    ),
                                  ],
                                  [t("Enrollment open")]
                                ),
                              ]
                            ),
                            h.div(
                              [h.Class("ctx ctx6")],
                              [
                                h.span(
                                  [
                                    h.Class(
                                      "font-bold text-[0.95em] max-[42rem]:text-[0.76em] tracking-[-0.01em] whitespace-nowrap"
                                    ),
                                  ],
                                  [t("saturday-schedule.pdf")]
                                ),
                                " ",
                                h.span(
                                  [h.Class(neutralPill)],
                                  [t("A4 · ready to print")]
                                ),
                              ]
                            ),
                            h.div(
                              [h.Class("scaffold"), h.AriaHidden(true)],
                              [
                                h.span([h.Class("rh rh1")], [t("Room A")]),
                                " ",
                                h.span([h.Class("rh rh2")], [t("Room B")]),
                                " ",
                                h.span(
                                  [h.Class("rh rh3")],
                                  [t("Workshop room")]
                                ),
                                " ",
                                h.span([h.Class("gl gl0")], []),
                                h.span([h.Class("gl gl1")], []),
                                h.span([h.Class("gl gl2")], []),
                                " ",
                                h.span([h.Class("tl tl1")], ["10:00"]),
                                " ",
                                h.span([h.Class("tl tl2")], ["12:00"]),
                                " ",
                                h.span([h.Class("tl tl3")], ["15:00"]),
                              ]
                            ),
                            h.div(
                              [h.Class("cellwarn"), h.AriaHidden(true)],
                              [
                                h.span(
                                  [
                                    h.Class(
                                      "absolute -top-[1.2em] left-[1.2em] z-10 inline-flex h-[1.9em] items-center whitespace-nowrap bg-danger-bg text-danger-text border border-danger-light text-[0.58em]/none font-bold tracking-[0.05em] uppercase text-box-trim-both px-[0.78em] rounded-full"
                                    ),
                                  ],
                                  [
                                    h.span(
                                      [h.Class("max-[42rem]:hidden")],
                                      [t("Room conflict")]
                                    ),
                                    h.span(
                                      [h.Class("hidden max-[42rem]:inline")],
                                      [t("Conflict")]
                                    ),
                                  ]
                                ),
                              ]
                            ),
                            h.article(
                              [h.Class("chip cA")],
                              [
                                h.span([h.Class("ct")], [t("Opening talk")]),
                                " ",
                                h.span(
                                  [h.Class(acceptedBadge)],
                                  [t("Accepted")]
                                ),
                              ]
                            ),
                            h.article(
                              [h.Class("chip cB")],
                              [
                                h.span(
                                  [h.Class("ct")],
                                  [t("Self-publishing: a survival guide")]
                                ),
                                " ",
                                h.span([h.Class(chipAuthor)], ["Piotrek"]),
                                " ",
                                h.span(
                                  [h.Class(acceptedBadge)],
                                  [t("Accepted")]
                                ),
                              ]
                            ),
                            h.article(
                              [h.Class("chip cC")],
                              [
                                h.span(
                                  [h.Class("ct")],
                                  [t("Two decades of convention mishaps")]
                                ),
                                " ",
                                h.span(
                                  [
                                    h.Class(
                                      "hidden group-has-[#k2:checked]/krok:inline-flex mt-auto self-end translate-x-[calc(0.58em_-_1px)] translate-y-[calc(0.42em_-_1px)] text-[0.6em] font-bold tracking-[0.04em] uppercase px-[0.83em] h-[2em] items-center text-box-trim-both rounded-full border whitespace-nowrap bg-warning-bg text-warning-text border-warning-light"
                                    ),
                                  ],
                                  [t("On hold")]
                                ),
                              ]
                            ),
                            h.article(
                              [h.Class("chip cD")],
                              [
                                h.span(
                                  [h.Class("ct")],
                                  [t("Board game prototyping workshop")]
                                ),
                                " ",
                                h.span([h.Class(chipAuthor)], ["Radowit"]),
                                " ",
                                h.span(
                                  [
                                    h.Class(
                                      "cw hidden group-has-[#k5:checked]/krok:inline text-[0.6em] font-semibold text-secondary-hover underline underline-offset-2"
                                    ),
                                  ],
                                  [t("Join the waiting list")]
                                ),
                                " ",
                                h.span(
                                  [h.Class(acceptedBadge)],
                                  [t("Accepted")]
                                ),
                                " ",
                                h.span(
                                  [
                                    h.Class(
                                      "hidden group-has-[#k5:checked]/krok:inline-flex mt-auto self-end translate-x-[calc(0.58em_-_1px)] translate-y-[calc(0.42em_-_1px)] text-[0.62em] font-bold px-[0.8em] h-[2em] items-center text-box-trim-both rounded-full border whitespace-nowrap bg-warning-bg text-warning-text border-warning-light"
                                    ),
                                  ],
                                  [t("Full · 12/12")]
                                ),
                              ]
                            ),
                            h.article(
                              [h.Class("chip cE")],
                              [
                                h.span(
                                  [h.Class("ct")],
                                  [t("Painting miniatures for beginners")]
                                ),
                                " ",
                                h.span(
                                  [h.Class(acceptedBadge)],
                                  [t("Accepted")]
                                ),
                                " ",
                                h.span(
                                  [
                                    h.Class(
                                      "hidden group-has-[#k5:checked]/krok:inline-flex mt-auto self-end translate-x-[calc(0.58em_-_1px)] translate-y-[calc(0.42em_-_1px)] text-[0.62em] font-bold px-[0.8em] h-[2em] items-center text-box-trim-both rounded-full border whitespace-nowrap bg-success-bg text-success-text border-success-light"
                                    ),
                                  ],
                                  [t("3 spots free")]
                                ),
                              ]
                            ),
                            h.article(
                              [h.Class("chip cF")],
                              [
                                h.span([h.Class("ct")], [t("Publisher Q&A")]),
                                " ",
                                h.span(
                                  [h.Class(chipAuthor)],
                                  ["Wytwórnia Wyobraźni"]
                                ),
                                " ",
                                h.span(
                                  [h.Class(acceptedBadge)],
                                  [t("Accepted")]
                                ),
                                " ",
                                h.span(
                                  [
                                    h.Class(
                                      "hidden group-has-[#k3:checked]/krok:block absolute top-[0.6em] right-[0.65em] w-[1.5em] h-[1.5em] rounded-full bg-danger text-white text-[0.68em] font-extrabold leading-[1.5em] text-center"
                                    ),
                                    h.AriaHidden(true),
                                  ],
                                  ["!"]
                                ),
                              ]
                            ),
                            h.article(
                              [h.Class("chip cG")],
                              [
                                h.span(
                                  [h.Class("ct")],
                                  [t("Community meetup")]
                                ),
                                " ",
                                h.span(
                                  [
                                    h.Class(
                                      "hidden group-has-[#k2:checked]/krok:inline-flex mt-auto self-end translate-x-[calc(0.58em_-_1px)] translate-y-[calc(0.42em_-_1px)] text-[0.6em] font-bold tracking-[0.04em] uppercase px-[0.83em] h-[2em] items-center text-box-trim-both rounded-full border whitespace-nowrap bg-info-bg text-info-text border-info-light"
                                    ),
                                  ],
                                  [tc("landing scena status", "New")]
                                ),
                                " ",
                                h.span(
                                  [
                                    h.Class(
                                      "hidden group-has-[#k3:checked]/krok:block absolute top-[0.6em] right-[0.65em] w-[1.5em] h-[1.5em] rounded-full bg-danger text-white text-[0.68em] font-extrabold leading-[1.5em] text-center"
                                    ),
                                    h.AriaHidden(true),
                                  ],
                                  ["!"]
                                ),
                              ]
                            ),
                            h.aside(
                              [h.Class("doorcard"), h.AriaHidden(true)],
                              [
                                h.span(
                                  [
                                    h.Class(
                                      "text-[0.68em] font-extrabold tracking-[0.16em] max-[22.5rem]:tracking-[0.06em] uppercase text-warm-700 whitespace-nowrap"
                                    ),
                                  ],
                                  [t("Workshop room")]
                                ),
                                h.p(
                                  [
                                    h.Class(
                                      "font-extrabold text-[0.95em] leading-[1.15] tracking-[-0.02em] mt-[0.32em] text-warm-900"
                                    ),
                                  ],
                                  [t("Board game prototyping workshop")]
                                ),
                                h.p(
                                  [
                                    h.Class(
                                      "text-[0.7em] font-semibold text-warm-700 mt-[0.5em]"
                                    ),
                                  ],
                                  [t("Saturday · 12:00 · run by Radowit")]
                                ),
                              ]
                            ),
                          ]
                        ),
                      ]
                    ),
                    h.div(
                      [h.Class("mt-[1.4rem] min-h-[6.5rem]")],
                      [
                        h.div(
                          [
                            h.Class(
                              "hidden group-has-[#k1:checked]/krok:block max-w-[56ch]"
                            ),
                          ],
                          [
                            h.h3(
                              [h.Class(actHeading)],
                              [
                                h.b([h.Class(actNumber)], ["01"]),
                                t("Proposals"),
                              ]
                            ),
                            h.p(
                              [h.Class(actBody)],
                              [
                                t(
                                  "Programme creators send proposals through a form with your questions. Every proposal lands straight in the event inbox."
                                ),
                              ]
                            ),
                          ]
                        ),
                        h.div(
                          [
                            h.Class(
                              "hidden group-has-[#k2:checked]/krok:block max-w-[56ch]"
                            ),
                          ],
                          [
                            h.h3(
                              [h.Class(actHeading)],
                              [
                                h.b([h.Class(actNumber)], ["02"]),
                                tc("landing walkthrough step", "Review"),
                              ]
                            ),
                            h.p(
                              [h.Class(actBody)],
                              [
                                t(
                                  "You review proposals and set statuses: accepted, on hold, new. The whole team works on the same programme state."
                                ),
                              ]
                            ),
                          ]
                        ),
                        h.div(
                          [
                            h.Class(
                              "hidden group-has-[#k3:checked]/krok:block max-w-[56ch]"
                            ),
                          ],
                          [
                            h.h3(
                              [h.Class(actHeading)],
                              [h.b([h.Class(actNumber)], ["03"]), t("Schedule")]
                            ),
                            h.p(
                              [h.Class(actBody)],
                              [
                                t(
                                  "You build the grid from tracks, rooms, and time slots. Two programme items in Room B at 15:00? Zagrajmy highlights the conflict before attendees see it."
                                ),
                              ]
                            ),
                          ]
                        ),
                        h.div(
                          [
                            h.Class(
                              "hidden group-has-[#k4:checked]/krok:block max-w-[56ch]"
                            ),
                          ],
                          [
                            h.h3(
                              [h.Class(actHeading)],
                              [
                                h.b([h.Class(actNumber)], ["04"]),
                                tc("landing walkthrough step", "Publish"),
                              ]
                            ),
                            h.p(
                              [h.Class(actBody)],
                              [
                                t(
                                  "You move the community meetup to the free workshop room and publish the event page. Attendees see the current programme at one address."
                                ),
                              ]
                            ),
                          ]
                        ),
                        h.div(
                          [
                            h.Class(
                              "hidden group-has-[#k5:checked]/krok:block max-w-[56ch]"
                            ),
                          ],
                          [
                            h.h3(
                              [h.Class(actHeading)],
                              [
                                h.b([h.Class(actNumber)], ["05"]),
                                t("Enrollment"),
                              ]
                            ),
                            h.p(
                              [h.Class(actBody)],
                              [
                                t(
                                  "You open enrollment with seat limits. A full workshop runs a waiting list, and free spots are visible right away."
                                ),
                              ]
                            ),
                          ]
                        ),
                        h.div(
                          [
                            h.Class(
                              "hidden group-has-[#k6:checked]/krok:block max-w-[56ch]"
                            ),
                          ],
                          [
                            h.h3(
                              [h.Class(actHeading)],
                              [
                                h.b([h.Class(actNumber)], ["06"]),
                                tc("landing walkthrough step", "Print"),
                              ]
                            ),
                            h.p(
                              [h.Class(actBody)],
                              [
                                t(
                                  "You print the schedule and the door cards straight from the current grid. A change in the programme simply means a fresh printout."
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
