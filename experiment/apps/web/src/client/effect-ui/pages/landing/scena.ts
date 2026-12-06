import type { Html } from "effect/ui/html";

import type { LandingContext } from "./context.js";

const neutralPill =
  "inline-flex items-center gap-[0.5em] text-[0.72em] font-semibold px-[0.9em] py-[0.25em] rounded-full border whitespace-nowrap shrink-0 border-border bg-bg-secondary text-foreground-secondary";

const acceptedBadge =
  "hidden group-has-[#k2:checked]/krok:inline-flex mt-auto self-end translate-x-[calc(0.58em_-_1px)] translate-y-[calc(0.42em_-_1px)] text-[0.6em] font-bold tracking-[0.04em] uppercase px-[0.83em] h-[2em] items-center text-box-trim-both rounded-full border whitespace-nowrap bg-success-bg text-success-text border-success-light";

const chipAuthor = "ca text-[0.66em] font-medium text-foreground-muted";

const actHeading = "font-bold text-[1.05rem] tracking-[-0.01em]";

const actNumber = "text-primary-hover tabular-nums mr-[0.4rem]";

const actBody = "mt-[0.35rem] text-foreground-secondary text-[0.98rem]";

export const scena = <M>(context: LandingContext, h: Html.H<M>) => {
  const { t, tc } = context.translator;

  return [
    h.section
      .class(
        "pt-[clamp(2.5rem,6vh,4.5rem)] pb-[clamp(3.5rem,8vh,6rem)] group-has-[#aud-gracz:checked]/aud:hidden"
      )
      .id("scena")
      .attr("aria-labelledby", "scena-heading")
      .children(
        h.div.class("max-w-7xl mx-auto px-4 md:px-6 lg:px-8").children(
          h.h2
            .id("scena-heading")
            .class(
              "reveal font-extrabold text-[clamp(1.8rem,4vw,2.9rem)] tracking-[-0.03em] leading-[1.08] max-w-[24ch]"
            )
            .children(
              t(
                "One event, six acts. The same programme cards play in every one."
              )
            ),
          h.p
            .class(
              "reveal mt-3 text-foreground-secondary max-w-[52ch] text-[1.05rem]"
            )
            .children(
              t(
                "Zagrajmy accompanies you from CFPs to printing the door cards, and online seat reservations during the event."
              )
            ),
          h.fieldset.class("group/krok min-w-0").children(
            h.legend.class("sr-only").children(t("Pick an act.")),
            h.input
              .class("sr-only")
              .attr("type", "radio")
              .attr("name", "landing-krok")
              .id("k1")
              .checked(true),
            h.input
              .class("sr-only")
              .attr("type", "radio")
              .attr("name", "landing-krok")
              .id("k2"),
            h.input
              .class("sr-only")
              .attr("type", "radio")
              .attr("name", "landing-krok")
              .id("k3"),
            h.input
              .class("sr-only")
              .attr("type", "radio")
              .attr("name", "landing-krok")
              .id("k4"),
            h.input
              .class("sr-only")
              .attr("type", "radio")
              .attr("name", "landing-krok")
              .id("k5"),
            h.input
              .class("sr-only")
              .attr("type", "radio")
              .attr("name", "landing-krok")
              .id("k6"),
            h.div.class("sc").children(
              h.div
                .class("ktabs")
                .children(
                  h.label
                    .attr("for", "k1")
                    .children(
                      h.b.children("01"),
                      " ",
                      h.span
                        .class("max-[42rem]:sr-only")
                        .children(t("Proposals"))
                    ),
                  " ",
                  h.label
                    .attr("for", "k2")
                    .children(
                      h.b.children("02"),
                      " ",
                      h.span
                        .class("max-[42rem]:sr-only")
                        .children(tc("landing walkthrough step", "Review"))
                    ),
                  " ",
                  h.label
                    .attr("for", "k3")
                    .children(
                      h.b.children("03"),
                      " ",
                      h.span
                        .class("max-[42rem]:sr-only")
                        .children(t("Schedule"))
                    ),
                  " ",
                  h.label
                    .attr("for", "k4")
                    .children(
                      h.b.children("04"),
                      " ",
                      h.span
                        .class("max-[42rem]:sr-only")
                        .children(tc("landing walkthrough step", "Publish"))
                    ),
                  " ",
                  h.label
                    .attr("for", "k5")
                    .children(
                      h.b.children("05"),
                      " ",
                      h.span
                        .class("max-[42rem]:sr-only")
                        .children(t("Enrollment"))
                    ),
                  " ",
                  h.label
                    .attr("for", "k6")
                    .children(
                      h.b.children("06"),
                      " ",
                      h.span
                        .class("max-[42rem]:sr-only")
                        .children(tc("landing walkthrough step", "Print"))
                    )
                ),
              h.div
                .class("mt-[1.1rem] overflow-x-auto rounded-[1.25rem]")
                .attr("tabindex", "0")
                .attr("role", "group")
                .attr(
                  "aria-label",
                  t("The programme grid, scrollable sideways")
                )
                .children(
                  h.div.class("stage").children(
                    h.div
                      .class("ctx ctx1")
                      .children(
                        h.span
                          .class(
                            "font-bold text-[0.95em] tracking-[-0.01em] max-[42rem]:hidden"
                          )
                          .children(t("Proposal inbox")),
                        " ",
                        h.span
                          .class(neutralPill)
                          .children(t("a form with your own questions")),
                        " ",
                        h.span.class(neutralPill).children(t("7 proposals"))
                      ),
                    h.div
                      .class("ctx ctx2")
                      .children(
                        h.span
                          .class(
                            "font-bold text-[0.95em] tracking-[-0.01em] max-[42rem]:hidden"
                          )
                          .children(t("Proposal review")),
                        " ",
                        h.span
                          .class(
                            "inline-flex items-center gap-[0.5em] text-[0.72em] font-semibold px-[0.9em] py-[0.25em] rounded-full border whitespace-nowrap shrink-0 bg-success-bg border-success-light text-success-text"
                          )
                          .children(t("5 accepted")),
                        " ",
                        h.span
                          .class(
                            "inline-flex items-center gap-[0.5em] text-[0.72em] font-semibold px-[0.9em] py-[0.25em] rounded-full border whitespace-nowrap shrink-0 bg-warning-bg border-warning-light text-warning-text"
                          )
                          .children(t("1 on hold")),
                        " ",
                        h.span
                          .class(
                            "inline-flex items-center gap-[0.5em] text-[0.72em] font-semibold px-[0.9em] py-[0.25em] rounded-full border whitespace-nowrap shrink-0 bg-info-bg border-info-light text-info-text"
                          )
                          .children(t("1 new"))
                      ),
                    h.div
                      .class("ctx ctx3")
                      .children(
                        h.span
                          .class(
                            "font-bold text-[0.95em] max-[42rem]:text-[0.76em] tracking-[-0.01em] whitespace-nowrap"
                          )
                          .children(t("Board Game Days 2026")),
                        " ",
                        h.span
                          .class(neutralPill)
                          .children(t("Saturday, 14 March")),
                        " ",
                        h.span
                          .class(
                            "inline-flex items-center gap-[0.5em] text-[0.72em] font-semibold px-[0.9em] py-[0.25em] rounded-full border whitespace-nowrap shrink-0 bg-danger-bg border-danger-light text-danger-text"
                          )
                          .children(t("1 room conflict"))
                      ),
                    h.div
                      .class("ctx ctx4")
                      .children(
                        h.span
                          .class(
                            "text-[0.78em] font-semibold text-foreground-secondary bg-bg-secondary border border-border rounded-full px-[1.15em] py-[0.35em] tracking-[0.01em] whitespace-nowrap"
                          )
                          .children(
                            "zagrajmy.net/",
                            h.b
                              .class("text-foreground font-bold")
                              .children("planszowkowe-dni-2026")
                          ),
                        " ",
                        h.span
                          .class(
                            "inline-flex items-center gap-[0.5em] text-[0.72em] font-semibold px-[0.9em] py-[0.25em] rounded-full border whitespace-nowrap shrink-0 bg-success-bg border-success-light text-success-text"
                          )
                          .children(tc("landing scena status", "Published"))
                      ),
                    h.div
                      .class("ctx ctx5")
                      .children(
                        h.span
                          .class(
                            "text-[0.78em] font-semibold text-foreground-secondary bg-bg-secondary border border-border rounded-full px-[1.15em] py-[0.35em] tracking-[0.01em] whitespace-nowrap"
                          )
                          .children(
                            "zagrajmy.net/",
                            h.b
                              .class("text-foreground font-bold")
                              .children("planszowkowe-dni-2026")
                          ),
                        " ",
                        h.span
                          .class(
                            "inline-flex items-center gap-[0.5em] text-[0.72em] font-semibold px-[0.9em] py-[0.25em] rounded-full border whitespace-nowrap shrink-0 bg-secondary-light border-secondary-light text-secondary-hover"
                          )
                          .children(t("Enrollment open"))
                      ),
                    h.div
                      .class("ctx ctx6")
                      .children(
                        h.span
                          .class(
                            "font-bold text-[0.95em] max-[42rem]:text-[0.76em] tracking-[-0.01em] whitespace-nowrap"
                          )
                          .children(t("saturday-schedule.pdf")),
                        " ",
                        h.span
                          .class(neutralPill)
                          .children(t("A4 · ready to print"))
                      ),
                    h.div
                      .class("scaffold")
                      .attr("aria-hidden", "true")
                      .children(
                        h.span.class("rh rh1").children(t("Room A")),
                        " ",
                        h.span.class("rh rh2").children(t("Room B")),
                        " ",
                        h.span.class("rh rh3").children(t("Workshop room")),
                        " ",
                        h.span.class("gl gl0"),
                        h.span.class("gl gl1"),
                        h.span.class("gl gl2"),
                        " ",
                        h.span.class("tl tl1").children("10:00"),
                        " ",
                        h.span.class("tl tl2").children("12:00"),
                        " ",
                        h.span.class("tl tl3").children("15:00")
                      ),
                    h.div
                      .class("cellwarn")
                      .attr("aria-hidden", "true")
                      .children(
                        h.span
                          .class(
                            "absolute -top-[1.2em] left-[1.2em] z-10 inline-flex h-[1.9em] items-center whitespace-nowrap bg-danger-bg text-danger-text border border-danger-light text-[0.58em]/none font-bold tracking-[0.05em] uppercase text-box-trim-both px-[0.78em] rounded-full"
                          )
                          .children(
                            h.span
                              .class("max-[42rem]:hidden")
                              .children(t("Room conflict")),
                            h.span
                              .class("hidden max-[42rem]:inline")
                              .children(t("Conflict"))
                          )
                      ),
                    h.article
                      .class("chip cA")
                      .children(
                        h.span.class("ct").children(t("Opening talk")),
                        " ",
                        h.span.class(acceptedBadge).children(t("Accepted"))
                      ),
                    h.article
                      .class("chip cB")
                      .children(
                        h.span
                          .class("ct")
                          .children(t("Self-publishing: a survival guide")),
                        " ",
                        h.span.class(chipAuthor).children("Piotrek"),
                        " ",
                        h.span.class(acceptedBadge).children(t("Accepted"))
                      ),
                    h.article
                      .class("chip cC")
                      .children(
                        h.span
                          .class("ct")
                          .children(t("Two decades of convention mishaps")),
                        " ",
                        h.span
                          .class(
                            "hidden group-has-[#k2:checked]/krok:inline-flex mt-auto self-end translate-x-[calc(0.58em_-_1px)] translate-y-[calc(0.42em_-_1px)] text-[0.6em] font-bold tracking-[0.04em] uppercase px-[0.83em] h-[2em] items-center text-box-trim-both rounded-full border whitespace-nowrap bg-warning-bg text-warning-text border-warning-light"
                          )
                          .children(t("On hold"))
                      ),
                    h.article
                      .class("chip cD")
                      .children(
                        h.span
                          .class("ct")
                          .children(t("Board game prototyping workshop")),
                        " ",
                        h.span.class(chipAuthor).children("Radowit"),
                        " ",
                        h.span
                          .class(
                            "cw hidden group-has-[#k5:checked]/krok:inline text-[0.6em] font-semibold text-secondary-hover underline underline-offset-2"
                          )
                          .children(t("Join the waiting list")),
                        " ",
                        h.span.class(acceptedBadge).children(t("Accepted")),
                        " ",
                        h.span
                          .class(
                            "hidden group-has-[#k5:checked]/krok:inline-flex mt-auto self-end translate-x-[calc(0.58em_-_1px)] translate-y-[calc(0.42em_-_1px)] text-[0.62em] font-bold px-[0.8em] h-[2em] items-center text-box-trim-both rounded-full border whitespace-nowrap bg-warning-bg text-warning-text border-warning-light"
                          )
                          .children(t("Full · 12/12"))
                      ),
                    h.article
                      .class("chip cE")
                      .children(
                        h.span
                          .class("ct")
                          .children(t("Painting miniatures for beginners")),
                        " ",
                        h.span.class(acceptedBadge).children(t("Accepted")),
                        " ",
                        h.span
                          .class(
                            "hidden group-has-[#k5:checked]/krok:inline-flex mt-auto self-end translate-x-[calc(0.58em_-_1px)] translate-y-[calc(0.42em_-_1px)] text-[0.62em] font-bold px-[0.8em] h-[2em] items-center text-box-trim-both rounded-full border whitespace-nowrap bg-success-bg text-success-text border-success-light"
                          )
                          .children(t("3 spots free"))
                      ),
                    h.article
                      .class("chip cF")
                      .children(
                        h.span.class("ct").children(t("Publisher Q&A")),
                        " ",
                        h.span
                          .class(chipAuthor)
                          .children("Wytwórnia Wyobraźni"),
                        " ",
                        h.span.class(acceptedBadge).children(t("Accepted")),
                        " ",
                        h.span
                          .class(
                            "hidden group-has-[#k3:checked]/krok:block absolute top-[0.6em] right-[0.65em] w-[1.5em] h-[1.5em] rounded-full bg-danger text-white text-[0.68em] font-extrabold leading-[1.5em] text-center"
                          )
                          .attr("aria-hidden", "true")
                          .children("!")
                      ),
                    h.article
                      .class("chip cG")
                      .children(
                        h.span.class("ct").children(t("Community meetup")),
                        " ",
                        h.span
                          .class(
                            "hidden group-has-[#k2:checked]/krok:inline-flex mt-auto self-end translate-x-[calc(0.58em_-_1px)] translate-y-[calc(0.42em_-_1px)] text-[0.6em] font-bold tracking-[0.04em] uppercase px-[0.83em] h-[2em] items-center text-box-trim-both rounded-full border whitespace-nowrap bg-info-bg text-info-text border-info-light"
                          )
                          .children(tc("landing scena status", "New")),
                        " ",
                        h.span
                          .class(
                            "hidden group-has-[#k3:checked]/krok:block absolute top-[0.6em] right-[0.65em] w-[1.5em] h-[1.5em] rounded-full bg-danger text-white text-[0.68em] font-extrabold leading-[1.5em] text-center"
                          )
                          .attr("aria-hidden", "true")
                          .children("!")
                      ),
                    h.aside
                      .class("doorcard")
                      .attr("aria-hidden", "true")
                      .children(
                        h.span
                          .class(
                            "text-[0.68em] font-extrabold tracking-[0.16em] max-[22.5rem]:tracking-[0.06em] uppercase text-warm-700 whitespace-nowrap"
                          )
                          .children(t("Workshop room")),
                        h.p
                          .class(
                            "font-extrabold text-[0.95em] leading-[1.15] tracking-[-0.02em] mt-[0.32em] text-warm-900"
                          )
                          .children(t("Board game prototyping workshop")),
                        h.p
                          .class(
                            "text-[0.7em] font-semibold text-warm-700 mt-[0.5em]"
                          )
                          .children(t("Saturday · 12:00 · run by Radowit"))
                      )
                  )
                ),
              h.div
                .class("mt-[1.4rem] min-h-[6.5rem]")
                .children(
                  h.div
                    .class(
                      "hidden group-has-[#k1:checked]/krok:block max-w-[56ch]"
                    )
                    .children(
                      h.h3
                        .class(actHeading)
                        .children(
                          h.b.class(actNumber).children("01"),
                          t("Proposals")
                        ),
                      h.p
                        .class(actBody)
                        .children(
                          t(
                            "Programme creators send proposals through a form with your questions. Every proposal lands straight in the event inbox."
                          )
                        )
                    ),
                  h.div
                    .class(
                      "hidden group-has-[#k2:checked]/krok:block max-w-[56ch]"
                    )
                    .children(
                      h.h3
                        .class(actHeading)
                        .children(
                          h.b.class(actNumber).children("02"),
                          tc("landing walkthrough step", "Review")
                        ),
                      h.p
                        .class(actBody)
                        .children(
                          t(
                            "You review proposals and set statuses: accepted, on hold, new. The whole team works on the same programme state."
                          )
                        )
                    ),
                  h.div
                    .class(
                      "hidden group-has-[#k3:checked]/krok:block max-w-[56ch]"
                    )
                    .children(
                      h.h3
                        .class(actHeading)
                        .children(
                          h.b.class(actNumber).children("03"),
                          t("Schedule")
                        ),
                      h.p
                        .class(actBody)
                        .children(
                          t(
                            "You build the grid from tracks, rooms, and time slots. Two programme items in Room B at 15:00? Zagrajmy highlights the conflict before attendees see it."
                          )
                        )
                    ),
                  h.div
                    .class(
                      "hidden group-has-[#k4:checked]/krok:block max-w-[56ch]"
                    )
                    .children(
                      h.h3
                        .class(actHeading)
                        .children(
                          h.b.class(actNumber).children("04"),
                          tc("landing walkthrough step", "Publish")
                        ),
                      h.p
                        .class(actBody)
                        .children(
                          t(
                            "You move the community meetup to the free workshop room and publish the event page. Attendees see the current programme at one address."
                          )
                        )
                    ),
                  h.div
                    .class(
                      "hidden group-has-[#k5:checked]/krok:block max-w-[56ch]"
                    )
                    .children(
                      h.h3
                        .class(actHeading)
                        .children(
                          h.b.class(actNumber).children("05"),
                          t("Enrollment")
                        ),
                      h.p
                        .class(actBody)
                        .children(
                          t(
                            "You open enrollment with seat limits. A full workshop runs a waiting list, and free spots are visible right away."
                          )
                        )
                    ),
                  h.div
                    .class(
                      "hidden group-has-[#k6:checked]/krok:block max-w-[56ch]"
                    )
                    .children(
                      h.h3
                        .class(actHeading)
                        .children(
                          h.b.class(actNumber).children("06"),
                          tc("landing walkthrough step", "Print")
                        ),
                      h.p
                        .class(actBody)
                        .children(
                          t(
                            "You print the schedule and the door cards straight from the current grid. A change in the programme simply means a fresh printout."
                          )
                        )
                    )
                )
            )
          )
        )
      ),
  ];
};
