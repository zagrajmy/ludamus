import type { Html } from "effect/ui/html";

import { informationCircleMini, userGroupMini } from "../../../../ui/icons.js";
import type { LandingFlags } from "../../../landing/flags.js";
import { Icon } from "../../kit/icon.js";
import { StrongText } from "../../kit/text.js";
import type { LandingContext } from "./context.js";

const participantRow =
  "flex items-center gap-[0.5625rem] bg-bg-tertiary rounded-[0.625rem] px-[0.625rem] py-[0.375rem] text-sm font-medium text-foreground";

const participantAvatar =
  "w-6 h-6 flex-none rounded-full border border-bg-secondary grid place-items-center text-[0.625rem] font-semibold tracking-[0.02em] bg-secondary-light text-secondary-hover";

const queuedAt =
  "ml-auto text-xs font-normal text-foreground-muted tabular-nums whitespace-nowrap";

export const groupEnrollment = <M>(
  model: LandingFlags,
  context: LandingContext,
  h: Html.H<M>
) => {
  const { t, tc } = context.translator;

  return [
    h.section
      .class(
        "bg-background text-foreground group-has-[#aud-gracz:checked]/aud:hidden"
      )
      .id("zapisy-grupowe")
      .attr("aria-labelledby", "p1-heading")
      .children(
        h.div
          .class(
            "max-w-7xl mx-auto px-4 md:px-6 lg:px-8 py-12 grid grid-cols-1 min-[920px]:grid-cols-[5fr_6fr] gap-11 min-[920px]:gap-16 items-center"
          )
          .children(
            h.div
              .class("min-w-0")
              .children(
                h.p
                  .class(
                    "mb-3 text-[0.8125rem] font-semibold tracking-[0.08em] uppercase text-secondary-hover"
                  )
                  .children(t("Enrollment and waiting lists")),
                h.h2
                  .class(
                    "mb-4 text-[clamp(1.75rem,4.5vw,2.5rem)] leading-[1.12] font-bold tracking-[-0.02em]"
                  )
                  .id("p1-heading")
                  .children(t("A group waits together and enters together")),
                h.p
                  .class(
                    "text-[1.0625rem] leading-[1.6] text-foreground-secondary max-w-[34rem] [&_strong]:text-foreground [&_strong]:font-semibold"
                  )
                  .children(
                    StrongText(
                      h,
                      t(
                        "Friends enroll in a programme item as <strong>one group</strong>. When seats run out, the whole group joins the waiting list, and seats are assigned in submission order. The group enters only when it fits in whole, <strong>always in its place in line</strong>."
                      )
                    )
                  )
              ),
            h.div.class("min-w-0 max-w-[470px] w-full mx-auto").children(
              h.div
                .class(
                  "p1-anim bg-bg-secondary border border-border rounded-2xl shadow-[0_1px_3px_rgba(0,0,0,0.06),0_12px_32px_-18px_rgba(61,55,50,0.25)] overflow-hidden"
                )
                .attr("aria-hidden", "true")
                .children(
                  h.div
                    .class(
                      "flex items-center justify-between gap-4 px-[1.125rem] py-[0.875rem] border-b border-border"
                    )
                    .children(
                      h.span
                        .class("font-semibold text-[0.9375rem] text-foreground")
                        .children(t("Call of Cthulhu: a one-shot")),
                      " ",
                      h.span
                        .class(
                          "text-foreground-muted text-[1.125rem] leading-none"
                        )
                        .children("×")
                    ),
                  h.div
                    .class(
                      "flex gap-1 px-3 border-b border-border text-[0.8125rem] font-medium"
                    )
                    .children(
                      h.span
                        .class(
                          "inline-flex items-center gap-[0.375rem] px-2 py-[0.625rem] text-foreground-muted border-b-2 border-transparent -mb-px"
                        )
                        .children(
                          Icon(h, informationCircleMini, "w-3.5 h-3.5"),
                          t("Info")
                        ),
                      " ",
                      h.span
                        .class(
                          "inline-flex items-center gap-[0.375rem] px-2 py-[0.625rem] text-primary-hover font-semibold border-b-2 border-primary -mb-px"
                        )
                        .children(
                          Icon(h, userGroupMini, "w-3.5 h-3.5"),
                          t("Participants"),
                          " ",
                          h.span
                            .class(
                              "p1-swap inline-flex items-center justify-center min-w-5 px-[0.3125rem] py-px rounded-md text-[0.6875rem] font-semibold tabular-nums leading-[1.2] bg-bg-tertiary text-foreground-secondary"
                            )
                            .children(
                              h.span.class("p1-n8").children("4"),
                              h.span.class("p1-n7").children("3"),
                              h.span.class("p1-n6").children("2")
                            ),
                          " ",
                          h.span
                            .class(
                              "p1-swap inline-flex items-center justify-center min-w-5 px-[0.3125rem] py-px rounded-md text-[0.6875rem] font-semibold tabular-nums leading-[1.2] bg-warning-bg text-warning-text"
                            )
                            .children(
                              h.span.class("p1-old").children("+3"),
                              h.span.class("p1-new").children("+1")
                            )
                        )
                    ),
                  h.div
                    .class("px-[1.125rem] pt-4 pb-[1.125rem]")
                    .children(
                      h.p
                        .class(
                          "mb-2 text-[0.8125rem] font-semibold text-foreground-secondary tabular-nums"
                        )
                        .children(
                          tc("landing group demo", "Enrolled"),
                          " (",
                          h.span
                            .class("p1-swap")
                            .children(
                              h.span.class("p1-n8").children("4"),
                              h.span.class("p1-n7").children("3"),
                              h.span.class("p1-n6").children("2")
                            ),
                          "/4)"
                        ),
                      h.div
                        .class(
                          "flow-root min-h-[calc(4*(var(--p1-row)+0.375rem))]"
                        )
                        .children(
                          h.div
                            .class("p1-fold p1-out p1-out1")
                            .children(
                              h.div
                                .class(participantRow)
                                .children(
                                  h.span
                                    .class(
                                      "w-6 h-6 flex-none rounded-full border border-bg-secondary grid place-items-center text-[0.625rem] font-semibold tracking-[0.02em] bg-info-bg text-info-text"
                                    )
                                    .children("MA"),
                                  "Marek"
                                )
                            ),
                          h.div
                            .class("p1-fold")
                            .children(
                              h.div
                                .class(participantRow)
                                .children(
                                  h.span
                                    .class(participantAvatar)
                                    .children("ZO"),
                                  "Zosia"
                                )
                            ),
                          h.div
                            .class("p1-fold")
                            .children(
                              h.div
                                .class(participantRow)
                                .children(
                                  h.span
                                    .class(
                                      "w-6 h-6 flex-none rounded-full border border-bg-secondary grid place-items-center text-[0.625rem] font-semibold tracking-[0.02em] bg-success-bg text-success-text"
                                    )
                                    .children("KU"),
                                  "Kuba"
                                )
                            ),
                          h.div
                            .class("p1-fold p1-out p1-out2")
                            .children(
                              h.div
                                .class(participantRow)
                                .children(
                                  h.span
                                    .class(participantAvatar)
                                    .children("WO"),
                                  "Wojtek"
                                )
                            ),
                          h.div
                            .class("p1-fold p1-in")
                            .children(
                              h.div
                                .class(participantRow)
                                .children(
                                  h.span
                                    .class(
                                      "w-6 h-6 flex-none rounded-full border border-bg-secondary grid place-items-center text-[0.625rem] font-semibold tracking-[0.02em] bg-success-bg text-success-text"
                                    )
                                    .children("AL"),
                                  "Ala"
                                )
                            ),
                          h.div
                            .class("p1-fold p1-in")
                            .children(
                              h.div
                                .class(participantRow)
                                .children(
                                  h.span
                                    .class(participantAvatar)
                                    .children("OL"),
                                  "Ola"
                                )
                            )
                        ),
                      h.p
                        .class(
                          "mt-4 mb-2 text-[0.8125rem] font-semibold text-foreground-secondary tabular-nums"
                        )
                        .children(t("Waiting list")),
                      h.div
                        .class(
                          "flow-root min-h-[calc(var(--p1-group)+var(--p1-row)+0.75rem)]"
                        )
                        .children(
                          h.div
                            .class("p1-groupfold p1-out p1-grpout")
                            .children(
                              h.div
                                .class(
                                  "p1-group relative border border-secondary bg-secondary-light/55 rounded-[0.8125rem] p-[0.3125rem] mt-[0.625rem]"
                                )
                                .children(
                                  h.span
                                    .class(
                                      "absolute -top-[0.5625rem] right-[0.625rem] inline-flex h-[1.125rem] items-center text-[0.65rem]/none font-semibold tracking-[0.03em] text-box-trim-both text-secondary-hover bg-secondary-light border border-secondary rounded-full px-[0.4375rem]"
                                    )
                                    .children(t("group")),
                                  h.div
                                    .class("p1-fold")
                                    .children(
                                      h.div
                                        .class(participantRow)
                                        .children(
                                          h.span
                                            .class(
                                              "w-6 h-6 flex-none rounded-[0.4375rem] bg-warning-bg border border-warning-light text-warning-text grid place-items-center text-xs font-bold tabular-nums"
                                            )
                                            .children("1"),
                                          "Ala",
                                          h.span
                                            .class(queuedAt)
                                            .children(t("4 Jul, 14:31"))
                                        )
                                    ),
                                  h.div
                                    .class("p1-fold")
                                    .children(
                                      h.div
                                        .class(participantRow)
                                        .children(
                                          h.span
                                            .class(
                                              "w-6 h-6 flex-none rounded-[0.4375rem] bg-warning-bg border border-warning-light text-warning-text grid place-items-center text-xs font-bold tabular-nums"
                                            )
                                            .children("2"),
                                          "Ola",
                                          h.span
                                            .class(queuedAt)
                                            .children(t("4 Jul, 14:31"))
                                        )
                                    )
                                )
                            ),
                          h.div
                            .class("p1-fold")
                            .children(
                              h.div
                                .class(participantRow)
                                .children(
                                  h.span
                                    .class(
                                      "p1-swap w-6 h-6 flex-none rounded-[0.4375rem] bg-warning-bg border border-warning-light text-warning-text place-items-center text-xs font-bold tabular-nums"
                                    )
                                    .children(
                                      h.span.class("p1-old").children("3"),
                                      h.span.class("p1-new").children("1")
                                    ),
                                  " Basia",
                                  h.span
                                    .class(queuedAt)
                                    .children(t("4 Jul, 15:02"))
                                )
                            )
                        )
                    )
                ),
              h.div
                .class("p1-cap p1-anim")
                .attr("aria-hidden", "true")
                .children(
                  h.p
                    .class("p1-cap1 text-pretty")
                    .children(
                      t(
                        "The group needs two seats. Nobody splits it up, and nobody skips past it."
                      )
                    ),
                  h.p
                    .class("p1-cap2 text-pretty")
                    .children(
                      t(
                        "Two seats free up: Ala and Ola enter together, and Basia moves to the front of the queue."
                      )
                    )
                ),
              h.p
                .class("sr-only")
                .children(
                  t(
                    "An animated demonstration of the waiting list: the programme item is full (4/4), and Ala and Ola wait in the queue as one group, with Basia in third place. When one person cancels (3/4), nobody enters: the group needs two seats and nobody splits it up or skips past it. Only when a second person cancels (2/4) do Ala and Ola enter the enrolled list together (4/4), and Basia moves from third to first place in the queue."
                  )
                )
            )
          )
      ),
  ];
};
