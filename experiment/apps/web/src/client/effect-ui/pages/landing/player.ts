import type { Html } from "effect/ui/html";

import type { LandingFlags } from "../../../landing/flags.js";
import { audienceSwitch } from "./audience-switch.js";
import type { LandingContext } from "./context.js";
import { conventionCards } from "./convention-cards.js";
import { encounterCards } from "./encounter-cards.js";
import { encounterPage } from "./encounter-page.js";

const cardHeading = "text-[1.05rem] font-bold tracking-[-0.01em] mb-2";

const iconRow =
  "flex gap-2 items-center text-foreground-secondary text-[0.84rem] mt-1";

const rowIcon = "w-3.5 h-3.5 flex-none text-foreground-muted";

const cardFooter = "flex justify-between items-center mt-[0.7rem]";

const seatCount =
  "inline-flex items-center gap-[0.35rem] text-secondary font-semibold text-[0.86rem] tabular-nums";

export const player = <M>(
  model: LandingFlags,
  context: LandingContext,
  h: Html.H<M>
) => {
  const { t } = context.translator;

  return [
    h.section
      .class(
        "hidden group-has-[#aud-gracz:checked]/aud:block pt-10 pb-[4.5rem] max-[30rem]:pt-6"
      )
      .attr("aria-labelledby", "g-hero-heading")
      .children(
        h.div.class("max-w-7xl mx-auto px-4 md:px-6 lg:px-8").children(
          h.div
            .class(
              "ld d1 mb-6 flex justify-end max-[30rem]:justify-center lg:float-right lg:mb-0 lg:ml-8"
            )
            .children(audienceSwitch(context, h)),
          h.h1
            .id("g-hero-heading")
            .class(
              "ld d2 text-[clamp(2rem,4.6vw,3.25rem)] font-extrabold tracking-[-0.03em] leading-[1.08] max-w-[52rem] text-balance"
            )
            .children(
              t("Your table, your game,"),
              " ",
              h.span
                .class("text-primary-hover dark:text-primary")
                .children(t("one link")),
              "."
            ),
          h.p
            .class(
              "ld d3 mt-[1.4rem] text-[clamp(1.05rem,2vw,1.25rem)] text-foreground-secondary max-w-xl"
            )
            .children(
              t(
                'You run an Encounter, send friends the link, and they click "I\'m in". You see right away who is coming and how many seats are left.'
              )
            ),
          h.div
            .class(
              "ld d4 mt-[2.2rem] flex flex-wrap items-center gap-4 max-[26rem]:*:w-full"
            )
            .children(
              model.encountersEnabled
                ? [
                    h.a
                      .class("btn btn-primary")
                      .attr("href", "/encounters/create/")
                      .children(t("Run an Encounter")),
                  ]
                : []
            ),
          h.p
            .class("ld d5 mt-[1.6rem] text-[0.95rem]")
            .children(
              h.a
                .class(
                  "text-foreground-muted font-medium underline underline-offset-[3px] decoration-border hover:text-foreground"
                )
                .attr("href", "#g-conventions-heading")
                .children(t("Browse events"))
            )
        )
      ),
    h.section
      .class(
        "hidden group-has-[#aud-gracz:checked]/aud:block pt-[clamp(2.5rem,6vh,4.5rem)] pb-[clamp(3.5rem,8vh,6rem)]"
      )
      .attr("aria-labelledby", "g-feed-heading")
      .children(
        h.div
          .class(
            "max-w-7xl mx-auto px-4 md:px-6 lg:px-8 grid grid-cols-[minmax(0,6fr)_minmax(0,5fr)] gap-12 items-center max-[900px]:grid-cols-1 max-[900px]:gap-8"
          )
          .children(
            h.div.children(
              h.p
                .class(
                  "reveal text-[0.78rem] font-bold tracking-[0.11em] uppercase text-foreground-muted mb-3"
                )
                .children(t("Open Encounters")),
              h.h2
                .id("g-feed-heading")
                .class(
                  "reveal text-[clamp(1.6rem,3.4vw,2.3rem)] font-extrabold tracking-[-0.02em] leading-[1.12] max-w-[24ch]"
                )
                .children(
                  t("Somewhere here a board is already being laid out")
                ),
              h.p
                .class(
                  "reveal mt-4 text-[1.05rem] text-foreground-secondary max-w-[34rem]"
                )
                .children(
                  t(
                    'Some Encounters are open to everyone. You browse the list, pick a table, and click "I\'m in". The rest is just playing.'
                  )
                ),
              h.p
                .class("reveal mt-[1.6rem] text-[0.95rem]")
                .children(
                  h.a
                    .class(
                      "text-foreground-muted font-medium underline underline-offset-[3px] decoration-border hover:text-foreground"
                    )
                    .attr("href", "/")
                    .children(t("See open Encounters on the events page"))
                )
            ),
            h.div
              .class(
                "max-w-[420px] justify-self-end w-full max-[900px]:justify-self-start"
              )
              .children(
                model.encounters.length > 0
                  ? [
                      h.div
                        .class("flex justify-between items-baseline mb-3")
                        .children(
                          h.span
                            .class(
                              "text-[0.7rem] font-semibold tracking-[0.1em] uppercase text-foreground-muted"
                            )
                            .children(t("Open Encounters"))
                        ),
                      h.div
                        .class("grid gap-3")
                        .children(encounterCards(model, context, h)),
                    ]
                  : [
                      h.span
                        .class("sr-only")
                        .children(
                          t(
                            'Animation: someone runs a new open Encounter, "Avalon on Friday night", which appears at the top of the list, and the number of people enrolled grows from one to three.'
                          )
                        ),
                      h.div
                        .class("flex justify-between items-baseline mb-3")
                        .attr("aria-hidden", "true")
                        .children(
                          h.span
                            .class(
                              "text-[0.7rem] font-semibold tracking-[0.1em] uppercase text-foreground-muted"
                            )
                            .children(t("Open Encounters")),
                          " ",
                          h.span
                            .class("text-[0.72rem] text-foreground-muted")
                            .children("zagrajmy.net/encounters")
                        ),
                      h.div
                        .class("g-slot")
                        .attr("aria-hidden", "true")
                        .children(
                          h.div.children(
                            h.article
                              .class("g-new card px-[1.1rem] py-4 mb-3")
                              .children(
                                h.h3
                                  .class(cardHeading)
                                  .children(t("Avalon on Friday night")),
                                h.p
                                  .class(iconRow)
                                  .children(
                                    h.svg
                                      .class(rowIcon)
                                      .attr("viewBox", "0 0 24 24")
                                      .attr("fill", "none")
                                      .attr("stroke", "currentColor")
                                      .attr("stroke-width", "2")
                                      .attr("stroke-linecap", "round")
                                      .children(
                                        h.rect
                                          .attr("x", "4")
                                          .attr("y", "4")
                                          .attr("width", "16")
                                          .attr("height", "16")
                                          .attr("rx", "3"),
                                        h.circle
                                          .attr("cx", "9")
                                          .attr("cy", "9")
                                          .attr("r", "1.3")
                                          .attr("fill", "currentColor")
                                          .attr("stroke", "none"),
                                        h.circle
                                          .attr("cx", "12")
                                          .attr("cy", "12")
                                          .attr("r", "1.3")
                                          .attr("fill", "currentColor")
                                          .attr("stroke", "none"),
                                        h.circle
                                          .attr("cx", "15")
                                          .attr("cy", "15")
                                          .attr("r", "1.3")
                                          .attr("fill", "currentColor")
                                          .attr("stroke", "none")
                                      ),
                                    t("The Resistance: Avalon")
                                  ),
                                h.p
                                  .class(iconRow)
                                  .children(
                                    h.svg
                                      .class(rowIcon)
                                      .attr("viewBox", "0 0 24 24")
                                      .attr("fill", "none")
                                      .attr("stroke", "currentColor")
                                      .attr("stroke-width", "2")
                                      .attr("stroke-linecap", "round")
                                      .children(
                                        h.circle
                                          .attr("cx", "12")
                                          .attr("cy", "12")
                                          .attr("r", "9"),
                                        h.path.attr("d", "M12 7v5l3 2")
                                      ),
                                    t("Friday, 20:30")
                                  ),
                                h.p
                                  .class(iconRow)
                                  .children(
                                    h.svg
                                      .class(rowIcon)
                                      .attr("viewBox", "0 0 24 24")
                                      .attr("fill", "none")
                                      .attr("stroke", "currentColor")
                                      .attr("stroke-width", "2")
                                      .attr("stroke-linecap", "round")
                                      .children(
                                        h.path.attr(
                                          "d",
                                          "M12 21s-6-5-6-10a6 6 0 1 1 12 0c0 5-6 10-6 10z"
                                        ),
                                        h.circle
                                          .attr("cx", "12")
                                          .attr("cy", "11")
                                          .attr("r", "2")
                                      ),
                                    t("at Marek's, Mokotów")
                                  ),
                                h.div
                                  .class(cardFooter)
                                  .children(
                                    h.span
                                      .class("flex -space-x-[7px]")
                                      .children(
                                        h.span
                                          .class(
                                            "w-6 h-6 rounded-full border-2 border-bg-secondary grid place-items-center text-[0.56rem] font-bold bg-[#f2e3d0] text-[#7a4d1d]"
                                          )
                                          .children("MK"),
                                        " ",
                                        h.span
                                          .class(
                                            "g-a2 w-6 h-6 rounded-full border-2 border-bg-secondary grid place-items-center text-[0.56rem] font-bold bg-[#e6d7f2] text-[#5b3a7e]"
                                          )
                                          .children("AN"),
                                        " ",
                                        h.span
                                          .class(
                                            "g-a3 w-6 h-6 rounded-full border-2 border-bg-secondary grid place-items-center text-[0.56rem] font-bold bg-[#f0d9e2] text-[#803a58]"
                                          )
                                          .children("JB")
                                      ),
                                    " ",
                                    h.span
                                      .class(seatCount)
                                      .children(
                                        h.svg
                                          .class("w-[15px] h-[15px]")
                                          .attr("viewBox", "0 0 24 24")
                                          .attr("fill", "none")
                                          .attr("stroke", "currentColor")
                                          .attr("stroke-width", "2")
                                          .attr("stroke-linecap", "round")
                                          .children(
                                            h.circle
                                              .attr("cx", "9")
                                              .attr("cy", "8")
                                              .attr("r", "3"),
                                            h.path.attr(
                                              "d",
                                              "M4 20c0-3 2.2-5 5-5s5 2 5 5"
                                            ),
                                            h.circle
                                              .attr("cx", "17")
                                              .attr("cy", "9")
                                              .attr("r", "2.5"),
                                            h.path.attr(
                                              "d",
                                              "M16 15.2c.3-.1.7-.2 1-.2 2.2 0 4 1.7 4 4"
                                            )
                                          ),
                                        h.span
                                          .class(
                                            "h-[1.25em] overflow-hidden leading-[1.25]"
                                          )
                                          .children(
                                            h.span
                                              .class("g-tickstrip")
                                              .children(
                                                h.span.children("1/4"),
                                                h.span.children("2/4"),
                                                h.span.children("3/4")
                                              )
                                          )
                                      )
                                  )
                              )
                          )
                        ),
                      h.article
                        .class("card px-[1.1rem] py-4 mb-3")
                        .children(
                          h.h3.class(cardHeading).children(t("Root for four")),
                          h.p
                            .class(iconRow)
                            .children(
                              h.svg
                                .class(rowIcon)
                                .attr("viewBox", "0 0 24 24")
                                .attr("fill", "none")
                                .attr("stroke", "currentColor")
                                .attr("stroke-width", "2")
                                .attr("stroke-linecap", "round")
                                .attr("aria-hidden", "true")
                                .children(
                                  h.rect
                                    .attr("x", "4")
                                    .attr("y", "4")
                                    .attr("width", "16")
                                    .attr("height", "16")
                                    .attr("rx", "3"),
                                  h.circle
                                    .attr("cx", "9")
                                    .attr("cy", "9")
                                    .attr("r", "1.3")
                                    .attr("fill", "currentColor")
                                    .attr("stroke", "none"),
                                  h.circle
                                    .attr("cx", "12")
                                    .attr("cy", "12")
                                    .attr("r", "1.3")
                                    .attr("fill", "currentColor")
                                    .attr("stroke", "none"),
                                  h.circle
                                    .attr("cx", "15")
                                    .attr("cy", "15")
                                    .attr("r", "1.3")
                                    .attr("fill", "currentColor")
                                    .attr("stroke", "none")
                                ),
                              "Root"
                            ),
                          h.p
                            .class(iconRow)
                            .children(
                              h.svg
                                .class(rowIcon)
                                .attr("viewBox", "0 0 24 24")
                                .attr("fill", "none")
                                .attr("stroke", "currentColor")
                                .attr("stroke-width", "2")
                                .attr("stroke-linecap", "round")
                                .attr("aria-hidden", "true")
                                .children(
                                  h.circle
                                    .attr("cx", "12")
                                    .attr("cy", "12")
                                    .attr("r", "9"),
                                  h.path.attr("d", "M12 7v5l3 2")
                                ),
                              t("Wednesday, 18:00")
                            ),
                          h.p
                            .class(iconRow)
                            .children(
                              h.svg
                                .class(rowIcon)
                                .attr("viewBox", "0 0 24 24")
                                .attr("fill", "none")
                                .attr("stroke", "currentColor")
                                .attr("stroke-width", "2")
                                .attr("stroke-linecap", "round")
                                .attr("aria-hidden", "true")
                                .children(
                                  h.path.attr(
                                    "d",
                                    "M12 21s-6-5-6-10a6 6 0 1 1 12 0c0 5-6 10-6 10z"
                                  ),
                                  h.circle
                                    .attr("cx", "12")
                                    .attr("cy", "11")
                                    .attr("r", "2")
                                ),
                              t("Planszówkarnia, the big table")
                            ),
                          h.div
                            .class(cardFooter)
                            .children(
                              h.span
                                .class("flex -space-x-[7px]")
                                .attr("aria-hidden", "true")
                                .children(
                                  h.span
                                    .class(
                                      "w-6 h-6 rounded-full border-2 border-bg-secondary grid place-items-center text-[0.56rem] font-bold bg-[#d5e8f2] text-[#2b5a75]"
                                    )
                                    .children("PK"),
                                  " ",
                                  h.span
                                    .class(
                                      "w-6 h-6 rounded-full border-2 border-bg-secondary grid place-items-center text-[0.56rem] font-bold bg-[#d9f0dd] text-[#2d6a3f]"
                                    )
                                    .children("RA"),
                                  " ",
                                  h.span
                                    .class(
                                      "w-6 h-6 rounded-full border-2 border-bg-secondary grid place-items-center text-[0.56rem] font-bold bg-[#e6d7f2] text-[#5b3a7e]"
                                    )
                                    .children("OW")
                                ),
                              " ",
                              h.span
                                .class(seatCount)
                                .children(
                                  h.svg
                                    .class("w-[15px] h-[15px]")
                                    .attr("viewBox", "0 0 24 24")
                                    .attr("fill", "none")
                                    .attr("stroke", "currentColor")
                                    .attr("stroke-width", "2")
                                    .attr("stroke-linecap", "round")
                                    .attr("aria-hidden", "true")
                                    .children(
                                      h.circle
                                        .attr("cx", "9")
                                        .attr("cy", "8")
                                        .attr("r", "3"),
                                      h.path.attr(
                                        "d",
                                        "M4 20c0-3 2.2-5 5-5s5 2 5 5"
                                      ),
                                      h.circle
                                        .attr("cx", "17")
                                        .attr("cy", "9")
                                        .attr("r", "2.5"),
                                      h.path.attr(
                                        "d",
                                        "M16 15.2c.3-.1.7-.2 1-.2 2.2 0 4 1.7 4 4"
                                      )
                                    ),
                                  "3/4"
                                )
                            )
                        ),
                      h.article
                        .class("card px-[1.1rem] py-4 mb-3")
                        .children(
                          h.h3
                            .class(cardHeading)
                            .children(t("The Witcher after dark")),
                          h.p
                            .class(iconRow)
                            .children(
                              h.svg
                                .class(rowIcon)
                                .attr("viewBox", "0 0 24 24")
                                .attr("fill", "none")
                                .attr("stroke", "currentColor")
                                .attr("stroke-width", "2")
                                .attr("stroke-linecap", "round")
                                .attr("aria-hidden", "true")
                                .children(
                                  h.rect
                                    .attr("x", "4")
                                    .attr("y", "4")
                                    .attr("width", "16")
                                    .attr("height", "16")
                                    .attr("rx", "3"),
                                  h.circle
                                    .attr("cx", "9")
                                    .attr("cy", "9")
                                    .attr("r", "1.3")
                                    .attr("fill", "currentColor")
                                    .attr("stroke", "none"),
                                  h.circle
                                    .attr("cx", "12")
                                    .attr("cy", "12")
                                    .attr("r", "1.3")
                                    .attr("fill", "currentColor")
                                    .attr("stroke", "none"),
                                  h.circle
                                    .attr("cx", "15")
                                    .attr("cy", "15")
                                    .attr("r", "1.3")
                                    .attr("fill", "currentColor")
                                    .attr("stroke", "none")
                                ),
                              t("The Witcher TRPG, an RPG session")
                            ),
                          h.p
                            .class(iconRow)
                            .children(
                              h.svg
                                .class(rowIcon)
                                .attr("viewBox", "0 0 24 24")
                                .attr("fill", "none")
                                .attr("stroke", "currentColor")
                                .attr("stroke-width", "2")
                                .attr("stroke-linecap", "round")
                                .attr("aria-hidden", "true")
                                .children(
                                  h.circle
                                    .attr("cx", "12")
                                    .attr("cy", "12")
                                    .attr("r", "9"),
                                  h.path.attr("d", "M12 7v5l3 2")
                                ),
                              t("Saturday, 17:00")
                            ),
                          h.p
                            .class(iconRow)
                            .children(
                              h.svg
                                .class(rowIcon)
                                .attr("viewBox", "0 0 24 24")
                                .attr("fill", "none")
                                .attr("stroke", "currentColor")
                                .attr("stroke-width", "2")
                                .attr("stroke-linecap", "round")
                                .attr("aria-hidden", "true")
                                .children(
                                  h.path.attr(
                                    "d",
                                    "M12 21s-6-5-6-10a6 6 0 1 1 12 0c0 5-6 10-6 10z"
                                  ),
                                  h.circle
                                    .attr("cx", "12")
                                    .attr("cy", "11")
                                    .attr("r", "2")
                                ),
                              t("Fantasy club, room B")
                            ),
                          h.div
                            .class(cardFooter)
                            .children(
                              h.span
                                .class("flex -space-x-[7px]")
                                .attr("aria-hidden", "true")
                                .children(
                                  h.span
                                    .class(
                                      "w-6 h-6 rounded-full border-2 border-bg-secondary grid place-items-center text-[0.56rem] font-bold bg-[#f0d9e2] text-[#803a58]"
                                    )
                                    .children("BK"),
                                  " ",
                                  h.span
                                    .class(
                                      "w-6 h-6 rounded-full border-2 border-bg-secondary grid place-items-center text-[0.56rem] font-bold bg-[#f2e3d0] text-[#7a4d1d]"
                                    )
                                    .children("TS")
                                ),
                              " ",
                              h.span
                                .class(seatCount)
                                .children(
                                  h.svg
                                    .class("w-[15px] h-[15px]")
                                    .attr("viewBox", "0 0 24 24")
                                    .attr("fill", "none")
                                    .attr("stroke", "currentColor")
                                    .attr("stroke-width", "2")
                                    .attr("stroke-linecap", "round")
                                    .attr("aria-hidden", "true")
                                    .children(
                                      h.circle
                                        .attr("cx", "9")
                                        .attr("cy", "8")
                                        .attr("r", "3"),
                                      h.path.attr(
                                        "d",
                                        "M4 20c0-3 2.2-5 5-5s5 2 5 5"
                                      ),
                                      h.circle
                                        .attr("cx", "17")
                                        .attr("cy", "9")
                                        .attr("r", "2.5"),
                                      h.path.attr(
                                        "d",
                                        "M16 15.2c.3-.1.7-.2 1-.2 2.2 0 4 1.7 4 4"
                                      )
                                    ),
                                  "4/5"
                                )
                            )
                        ),
                      h.article
                        .class("card px-[1.1rem] py-4")
                        .children(
                          h.h3
                            .class(cardHeading)
                            .children(t("Morning Terraforming")),
                          h.p
                            .class(iconRow)
                            .children(
                              h.svg
                                .class(rowIcon)
                                .attr("viewBox", "0 0 24 24")
                                .attr("fill", "none")
                                .attr("stroke", "currentColor")
                                .attr("stroke-width", "2")
                                .attr("stroke-linecap", "round")
                                .attr("aria-hidden", "true")
                                .children(
                                  h.rect
                                    .attr("x", "4")
                                    .attr("y", "4")
                                    .attr("width", "16")
                                    .attr("height", "16")
                                    .attr("rx", "3"),
                                  h.circle
                                    .attr("cx", "9")
                                    .attr("cy", "9")
                                    .attr("r", "1.3")
                                    .attr("fill", "currentColor")
                                    .attr("stroke", "none"),
                                  h.circle
                                    .attr("cx", "12")
                                    .attr("cy", "12")
                                    .attr("r", "1.3")
                                    .attr("fill", "currentColor")
                                    .attr("stroke", "none"),
                                  h.circle
                                    .attr("cx", "15")
                                    .attr("cy", "15")
                                    .attr("r", "1.3")
                                    .attr("fill", "currentColor")
                                    .attr("stroke", "none")
                                ),
                              t("Terraforming Mars")
                            ),
                          h.p
                            .class(iconRow)
                            .children(
                              h.svg
                                .class(rowIcon)
                                .attr("viewBox", "0 0 24 24")
                                .attr("fill", "none")
                                .attr("stroke", "currentColor")
                                .attr("stroke-width", "2")
                                .attr("stroke-linecap", "round")
                                .attr("aria-hidden", "true")
                                .children(
                                  h.circle
                                    .attr("cx", "12")
                                    .attr("cy", "12")
                                    .attr("r", "9"),
                                  h.path.attr("d", "M12 7v5l3 2")
                                ),
                              t("Sunday, 10:00")
                            ),
                          h.p
                            .class(iconRow)
                            .children(
                              h.svg
                                .class(rowIcon)
                                .attr("viewBox", "0 0 24 24")
                                .attr("fill", "none")
                                .attr("stroke", "currentColor")
                                .attr("stroke-width", "2")
                                .attr("stroke-linecap", "round")
                                .attr("aria-hidden", "true")
                                .children(
                                  h.path.attr(
                                    "d",
                                    "M12 21s-6-5-6-10a6 6 0 1 1 12 0c0 5-6 10-6 10z"
                                  ),
                                  h.circle
                                    .attr("cx", "12")
                                    .attr("cy", "11")
                                    .attr("r", "2")
                                ),
                              t("Pionek café")
                            ),
                          h.div
                            .class(cardFooter)
                            .children(
                              h.span
                                .class("flex -space-x-[7px]")
                                .attr("aria-hidden", "true")
                                .children(
                                  h.span
                                    .class(
                                      "w-6 h-6 rounded-full border-2 border-bg-secondary grid place-items-center text-[0.56rem] font-bold bg-[#d9f0dd] text-[#2d6a3f]"
                                    )
                                    .children("KL"),
                                  " ",
                                  h.span
                                    .class(
                                      "w-6 h-6 rounded-full border-2 border-bg-secondary grid place-items-center text-[0.56rem] font-bold bg-[#d5e8f2] text-[#2b5a75]"
                                    )
                                    .children("MW")
                                ),
                              " ",
                              h.span
                                .class(seatCount)
                                .children(
                                  h.svg
                                    .class("w-[15px] h-[15px]")
                                    .attr("viewBox", "0 0 24 24")
                                    .attr("fill", "none")
                                    .attr("stroke", "currentColor")
                                    .attr("stroke-width", "2")
                                    .attr("stroke-linecap", "round")
                                    .attr("aria-hidden", "true")
                                    .children(
                                      h.circle
                                        .attr("cx", "9")
                                        .attr("cy", "8")
                                        .attr("r", "3"),
                                      h.path.attr(
                                        "d",
                                        "M4 20c0-3 2.2-5 5-5s5 2 5 5"
                                      ),
                                      h.circle
                                        .attr("cx", "17")
                                        .attr("cy", "9")
                                        .attr("r", "2.5"),
                                      h.path.attr(
                                        "d",
                                        "M16 15.2c.3-.1.7-.2 1-.2 2.2 0 4 1.7 4 4"
                                      )
                                    ),
                                  "2/5"
                                )
                            )
                        ),
                    ]
              )
          )
      ),
    ...encounterPage(model, context, h),
    h.section
      .class("hidden group-has-[#aud-gracz:checked]/aud:block pt-16 pb-4")
      .attr("aria-labelledby", "g-final-heading")
      .children(
        h.div
          .class("max-w-7xl mx-auto px-4 md:px-6 lg:px-8")
          .children(
            h.div
              .class(
                "reveal bg-warm-900 text-warm-50 rounded-3xl px-8 py-14 text-center [&_:focus-visible]:outline-[#fdfcfb] print:bg-transparent print:border print:border-border print:text-foreground"
              )
              .children(
                h.h2
                  .id("g-final-heading")
                  .class(
                    "text-[clamp(1.6rem,3.4vw,2.3rem)] font-extrabold tracking-[-0.02em] leading-[1.12] text-warm-50 print:text-foreground"
                  )
                  .children(t("Who is laying out a board today?")),
                h.p
                  .class(
                    "mt-4 mx-auto max-w-[34rem] text-warm-400 text-[1.05rem] print:text-foreground-secondary"
                  )
                  .children(
                    t(
                      "Run an Encounter and send friends the link. It will take you less time than setting up the board."
                    )
                  ),
                h.div
                  .class(
                    "mt-[2.2rem] flex flex-wrap items-center justify-center gap-4 max-[26rem]:*:w-full"
                  )
                  .children(
                    model.encountersEnabled
                      ? [
                          h.a
                            .class("btn btn-primary [--shade:rgba(0,0,0,0.5)]")
                            .attr("href", "/encounters/create/")
                            .children(t("Run an Encounter")),
                        ]
                      : [
                          h.a
                            .class("btn btn-primary [--shade:rgba(0,0,0,0.5)]")
                            .attr("href", "#g-conventions-heading")
                            .children(t("Browse events")),
                        ]
                  ),
                h.p
                  .class(
                    "mt-4 mx-auto max-w-[34rem] text-warm-400 text-[1.05rem] print:hidden"
                  )
                  .children(
                    t("Organizing a conference or a meetup?"),
                    " ",
                    h.a
                      .attr("href", "#")
                      .class(
                        "font-semibold underline underline-offset-[3px] cursor-pointer hover:text-warm-50"
                      )
                      .children(t("See the organizer page")),
                    "."
                  )
              )
          )
      ),
    h.section
      .class("hidden group-has-[#aud-gracz:checked]/aud:block pt-12 pb-16")
      .attr("aria-labelledby", "g-conventions-heading")
      .children(
        h.div
          .class("max-w-7xl mx-auto px-4 md:px-6 lg:px-8")
          .children(
            h.p
              .class(
                "reveal text-[0.78rem] font-bold tracking-[0.11em] uppercase text-foreground-muted mb-3"
              )
              .children(t("Conventions")),
            h.h2
              .id("g-conventions-heading")
              .class(
                "reveal text-[clamp(1.6rem,3.4vw,2.3rem)] font-extrabold tracking-[-0.02em] leading-[1.12] max-w-[24ch]"
              )
              .children(t("Enrollment and the programme in one place")),
            h.p
              .class(
                "reveal mt-4 text-[1.05rem] text-foreground-secondary max-w-[38rem]"
              )
              .children(
                t(
                  "Zagrajmy runs the programme of real conventions: you browse the schedule, enroll in programme items, and see free seats live."
                )
              ),
            h.div.class("reveal mt-6").children(conventionCards(model, h))
          )
      ),
  ];
};
