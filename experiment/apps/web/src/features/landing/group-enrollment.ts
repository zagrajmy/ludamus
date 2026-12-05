import type { HtmlBuilder } from "foldkit/html";

import type { LandingMessage } from "../../client/landing/message.js";
import type { LandingModel } from "../../client/landing/model.js";
import { icon } from "../../ui/icon.js";
import { informationCircleMini, userGroupMini } from "../../ui/icons.js";
import { strongText } from "../../ui/rich-text.js";
import type { PageContext } from "../page-context.js";

type H = HtmlBuilder<LandingMessage>;

const participantRow =
  "flex items-center gap-[0.5625rem] bg-bg-tertiary rounded-[0.625rem] px-[0.625rem] py-[0.375rem] text-sm font-medium text-foreground";

const participantAvatar =
  "w-6 h-6 flex-none rounded-full border border-bg-secondary grid place-items-center text-[0.625rem] font-semibold tracking-[0.02em] bg-secondary-light text-secondary-hover";

const queuedAt =
  "ml-auto text-xs font-normal text-foreground-muted tabular-nums whitespace-nowrap";

export const groupEnrollment = (
  model: LandingModel,
  context: PageContext,
  h: H
) => {
  const { t, tc } = context.translator;

  return [
    h.section(
      [
        h.Class(
          "bg-background text-foreground group-has-[#aud-gracz:checked]/aud:hidden"
        ),
        h.Id("zapisy-grupowe"),
        h.AriaLabelledBy("p1-heading"),
      ],
      [
        h.div(
          [
            h.Class(
              "max-w-7xl mx-auto px-4 md:px-6 lg:px-8 py-12 grid grid-cols-1 min-[920px]:grid-cols-[5fr_6fr] gap-11 min-[920px]:gap-16 items-center"
            ),
          ],
          [
            h.div(
              [h.Class("min-w-0")],
              [
                h.p(
                  [
                    h.Class(
                      "mb-3 text-[0.8125rem] font-semibold tracking-[0.08em] uppercase text-secondary-hover"
                    ),
                  ],
                  [t("Enrollment and waiting lists")]
                ),
                h.h2(
                  [
                    h.Class(
                      "mb-4 text-[clamp(1.75rem,4.5vw,2.5rem)] leading-[1.12] font-bold tracking-[-0.02em]"
                    ),
                    h.Id("p1-heading"),
                  ],
                  [t("A group waits together and enters together")]
                ),
                h.p(
                  [
                    h.Class(
                      "text-[1.0625rem] leading-[1.6] text-foreground-secondary max-w-[34rem] [&_strong]:text-foreground [&_strong]:font-semibold"
                    ),
                  ],
                  strongText(
                    t(
                      "Friends enroll in a programme item as <strong>one group</strong>. When seats run out, the whole group joins the waiting list, and seats are assigned in submission order. The group enters only when it fits in whole, <strong>always in its place in line</strong>."
                    ),
                    h
                  )
                ),
              ]
            ),
            h.div(
              [h.Class("min-w-0 max-w-[470px] w-full mx-auto")],
              [
                h.div(
                  [
                    h.Class(
                      "p1-anim bg-bg-secondary border border-border rounded-2xl shadow-[0_1px_3px_rgba(0,0,0,0.06),0_12px_32px_-18px_rgba(61,55,50,0.25)] overflow-hidden"
                    ),
                    h.AriaHidden(true),
                  ],
                  [
                    h.div(
                      [
                        h.Class(
                          "flex items-center justify-between gap-4 px-[1.125rem] py-[0.875rem] border-b border-border"
                        ),
                      ],
                      [
                        h.span(
                          [
                            h.Class(
                              "font-semibold text-[0.9375rem] text-foreground"
                            ),
                          ],
                          [t("Call of Cthulhu: a one-shot")]
                        ),
                        " ",
                        h.span(
                          [
                            h.Class(
                              "text-foreground-muted text-[1.125rem] leading-none"
                            ),
                          ],
                          ["×"]
                        ),
                      ]
                    ),
                    h.div(
                      [
                        h.Class(
                          "flex gap-1 px-3 border-b border-border text-[0.8125rem] font-medium"
                        ),
                      ],
                      [
                        h.span(
                          [
                            h.Class(
                              "inline-flex items-center gap-[0.375rem] px-2 py-[0.625rem] text-foreground-muted border-b-2 border-transparent -mb-px"
                            ),
                          ],
                          [
                            icon(
                              informationCircleMini,
                              { class: "w-3.5 h-3.5" },
                              h
                            ),
                            t("Info"),
                          ]
                        ),
                        " ",
                        h.span(
                          [
                            h.Class(
                              "inline-flex items-center gap-[0.375rem] px-2 py-[0.625rem] text-primary-hover font-semibold border-b-2 border-primary -mb-px"
                            ),
                          ],
                          [
                            icon(userGroupMini, { class: "w-3.5 h-3.5" }, h),
                            t("Participants"),
                            " ",
                            h.span(
                              [
                                h.Class(
                                  "p1-swap inline-flex items-center justify-center min-w-5 px-[0.3125rem] py-px rounded-md text-[0.6875rem] font-semibold tabular-nums leading-[1.2] bg-bg-tertiary text-foreground-secondary"
                                ),
                              ],
                              [
                                h.span([h.Class("p1-n8")], ["4"]),
                                h.span([h.Class("p1-n7")], ["3"]),
                                h.span([h.Class("p1-n6")], ["2"]),
                              ]
                            ),
                            " ",
                            h.span(
                              [
                                h.Class(
                                  "p1-swap inline-flex items-center justify-center min-w-5 px-[0.3125rem] py-px rounded-md text-[0.6875rem] font-semibold tabular-nums leading-[1.2] bg-warning-bg text-warning-text"
                                ),
                              ],
                              [
                                h.span([h.Class("p1-old")], ["+3"]),
                                h.span([h.Class("p1-new")], ["+1"]),
                              ]
                            ),
                          ]
                        ),
                      ]
                    ),
                    h.div(
                      [h.Class("px-[1.125rem] pt-4 pb-[1.125rem]")],
                      [
                        h.p(
                          [
                            h.Class(
                              "mb-2 text-[0.8125rem] font-semibold text-foreground-secondary tabular-nums"
                            ),
                          ],
                          [
                            tc("landing group demo", "Enrolled"),
                            " (",
                            h.span(
                              [h.Class("p1-swap")],
                              [
                                h.span([h.Class("p1-n8")], ["4"]),
                                h.span([h.Class("p1-n7")], ["3"]),
                                h.span([h.Class("p1-n6")], ["2"]),
                              ]
                            ),
                            "/4)",
                          ]
                        ),
                        h.div(
                          [
                            h.Class(
                              "flow-root min-h-[calc(4*(var(--p1-row)+0.375rem))]"
                            ),
                          ],
                          [
                            h.div(
                              [h.Class("p1-fold p1-out p1-out1")],
                              [
                                h.div(
                                  [h.Class(participantRow)],
                                  [
                                    h.span(
                                      [
                                        h.Class(
                                          "w-6 h-6 flex-none rounded-full border border-bg-secondary grid place-items-center text-[0.625rem] font-semibold tracking-[0.02em] bg-info-bg text-info-text"
                                        ),
                                      ],
                                      ["MA"]
                                    ),
                                    "Marek",
                                  ]
                                ),
                              ]
                            ),
                            h.div(
                              [h.Class("p1-fold")],
                              [
                                h.div(
                                  [h.Class(participantRow)],
                                  [
                                    h.span(
                                      [h.Class(participantAvatar)],
                                      ["ZO"]
                                    ),
                                    "Zosia",
                                  ]
                                ),
                              ]
                            ),
                            h.div(
                              [h.Class("p1-fold")],
                              [
                                h.div(
                                  [h.Class(participantRow)],
                                  [
                                    h.span(
                                      [
                                        h.Class(
                                          "w-6 h-6 flex-none rounded-full border border-bg-secondary grid place-items-center text-[0.625rem] font-semibold tracking-[0.02em] bg-success-bg text-success-text"
                                        ),
                                      ],
                                      ["KU"]
                                    ),
                                    "Kuba",
                                  ]
                                ),
                              ]
                            ),
                            h.div(
                              [h.Class("p1-fold p1-out p1-out2")],
                              [
                                h.div(
                                  [h.Class(participantRow)],
                                  [
                                    h.span(
                                      [h.Class(participantAvatar)],
                                      ["WO"]
                                    ),
                                    "Wojtek",
                                  ]
                                ),
                              ]
                            ),
                            h.div(
                              [h.Class("p1-fold p1-in")],
                              [
                                h.div(
                                  [h.Class(participantRow)],
                                  [
                                    h.span(
                                      [
                                        h.Class(
                                          "w-6 h-6 flex-none rounded-full border border-bg-secondary grid place-items-center text-[0.625rem] font-semibold tracking-[0.02em] bg-success-bg text-success-text"
                                        ),
                                      ],
                                      ["AL"]
                                    ),
                                    "Ala",
                                  ]
                                ),
                              ]
                            ),
                            h.div(
                              [h.Class("p1-fold p1-in")],
                              [
                                h.div(
                                  [h.Class(participantRow)],
                                  [
                                    h.span(
                                      [h.Class(participantAvatar)],
                                      ["OL"]
                                    ),
                                    "Ola",
                                  ]
                                ),
                              ]
                            ),
                          ]
                        ),
                        h.p(
                          [
                            h.Class(
                              "mt-4 mb-2 text-[0.8125rem] font-semibold text-foreground-secondary tabular-nums"
                            ),
                          ],
                          [t("Waiting list")]
                        ),
                        h.div(
                          [
                            h.Class(
                              "flow-root min-h-[calc(var(--p1-group)+var(--p1-row)+0.75rem)]"
                            ),
                          ],
                          [
                            h.div(
                              [h.Class("p1-groupfold p1-out p1-grpout")],
                              [
                                h.div(
                                  [
                                    h.Class(
                                      "p1-group relative border border-secondary bg-secondary-light/55 rounded-[0.8125rem] p-[0.3125rem] mt-[0.625rem]"
                                    ),
                                  ],
                                  [
                                    h.span(
                                      [
                                        h.Class(
                                          "absolute -top-[0.5625rem] right-[0.625rem] inline-flex h-[1.125rem] items-center text-[0.65rem]/none font-semibold tracking-[0.03em] text-box-trim-both text-secondary-hover bg-secondary-light border border-secondary rounded-full px-[0.4375rem]"
                                        ),
                                      ],
                                      [t("group")]
                                    ),
                                    h.div(
                                      [h.Class("p1-fold")],
                                      [
                                        h.div(
                                          [h.Class(participantRow)],
                                          [
                                            h.span(
                                              [
                                                h.Class(
                                                  "w-6 h-6 flex-none rounded-[0.4375rem] bg-warning-bg border border-warning-light text-warning-text grid place-items-center text-xs font-bold tabular-nums"
                                                ),
                                              ],
                                              ["1"]
                                            ),
                                            "Ala",
                                            h.span(
                                              [h.Class(queuedAt)],
                                              [t("4 Jul, 14:31")]
                                            ),
                                          ]
                                        ),
                                      ]
                                    ),
                                    h.div(
                                      [h.Class("p1-fold")],
                                      [
                                        h.div(
                                          [h.Class(participantRow)],
                                          [
                                            h.span(
                                              [
                                                h.Class(
                                                  "w-6 h-6 flex-none rounded-[0.4375rem] bg-warning-bg border border-warning-light text-warning-text grid place-items-center text-xs font-bold tabular-nums"
                                                ),
                                              ],
                                              ["2"]
                                            ),
                                            "Ola",
                                            h.span(
                                              [h.Class(queuedAt)],
                                              [t("4 Jul, 14:31")]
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
                              [h.Class("p1-fold")],
                              [
                                h.div(
                                  [h.Class(participantRow)],
                                  [
                                    h.span(
                                      [
                                        h.Class(
                                          "p1-swap w-6 h-6 flex-none rounded-[0.4375rem] bg-warning-bg border border-warning-light text-warning-text place-items-center text-xs font-bold tabular-nums"
                                        ),
                                      ],
                                      [
                                        h.span([h.Class("p1-old")], ["3"]),
                                        h.span([h.Class("p1-new")], ["1"]),
                                      ]
                                    ),
                                    " Basia",
                                    h.span(
                                      [h.Class(queuedAt)],
                                      [t("4 Jul, 15:02")]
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
                h.div(
                  [h.Class("p1-cap p1-anim"), h.AriaHidden(true)],
                  [
                    h.p(
                      [h.Class("p1-cap1 text-pretty")],
                      [
                        t(
                          "The group needs two seats. Nobody splits it up, and nobody skips past it."
                        ),
                      ]
                    ),
                    h.p(
                      [h.Class("p1-cap2 text-pretty")],
                      [
                        t(
                          "Two seats free up: Ala and Ola enter together, and Basia moves to the front of the queue."
                        ),
                      ]
                    ),
                  ]
                ),
                h.p(
                  [h.Class("sr-only")],
                  [
                    t(
                      "An animated demonstration of the waiting list: the programme item is full (4/4), and Ala and Ola wait in the queue as one group, with Basia in third place. When one person cancels (3/4), nobody enters: the group needs two seats and nobody splits it up or skips past it. Only when a second person cancels (2/4) do Ala and Ola enter the enrolled list together (4/4), and Basia moves from third to first place in the queue."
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
