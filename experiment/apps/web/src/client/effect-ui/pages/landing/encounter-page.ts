import type { Html } from "effect/ui/html";

import type { LandingFlags } from "../../../landing/flags.js";
import type { LandingContext } from "./context.js";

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

export const encounterPage = <M>(
  model: LandingFlags,
  context: LandingContext,
  h: Html.H<M>
) => {
  const { t, tc } = context.translator;

  return [
    h.section
      .class(
        "hidden group-has-[#aud-gracz:checked]/aud:block bg-background text-foreground px-5 py-[4.5rem] max-[620px]:px-4 max-[620px]:py-12"
      )
      .attr("aria-labelledby", "e1-heading")
      .children(
        h.div
          .class(
            "max-w-[1080px] mx-auto grid grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-12 items-center max-[900px]:grid-cols-1 max-[900px]:gap-8"
          )
          .children(
            h.div.children(
              h.p
                .class(
                  "text-[0.8rem] font-semibold tracking-[0.12em] uppercase text-primary"
                )
                .children(t("The Encounter page")),
              h.h2
                .class(
                  "text-[clamp(1.7rem,3.5vw,2.4rem)] font-extrabold leading-[1.12] tracking-[-0.02em] mt-3 mb-4"
                )
                .id("e1-heading")
                .children(t("One page instead of twenty messages")),
              h.p
                .class("text-[1.05rem] leading-[1.6] text-foreground-secondary")
                .children(
                  t(
                    "Every Encounter gets its own page: game, time, place, the participant list, and free seats in one view. The same link works as a QR code, and the countdown shows how much time is left until the game."
                  )
                )
            ),
            h.div
              .class(
                "grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-4 items-start max-[620px]:grid-cols-1"
              )
              .children(
                h.span
                  .class("sr-only")
                  .children(
                    t(
                      "A preview of an encounter page: Brass: Birmingham on Thursday, with tiles with the game, time, place, and free seats, a participant list, a countdown of 2 days, 7 hours and 58 minutes left until the encounter, and a link to share."
                    )
                  ),
                h.div
                  .class("card p-5")
                  .attr("aria-hidden", "true")
                  .children(
                    h.p
                      .class("italic text-[0.85rem] text-foreground-secondary")
                      .children(t("Piotrek invites you to an encounter")),
                    h.h3
                      .class(
                        "text-[1.3rem] font-bold tracking-[-0.01em] mt-[0.35rem] mb-4"
                      )
                      .children(t("Brass: Birmingham on Thursday")),
                    h.div
                      .class(
                        "grid grid-cols-2 gap-[0.6rem] max-[410px]:grid-cols-1"
                      )
                      .children(
                        h.div
                          .class(infoTile)
                          .children(
                            h.svg
                              .class(infoTileIcon)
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
                            h.div.children(
                              h.div.class(infoTileLabel).children(t("Game")),
                              h.div
                                .class(infoTileValue)
                                .children("Brass: Birmingham")
                            )
                          ),
                        h.div
                          .class(infoTile)
                          .children(
                            h.svg
                              .class(infoTileIcon)
                              .attr("viewBox", "0 0 24 24")
                              .attr("fill", "none")
                              .attr("stroke", "currentColor")
                              .attr("stroke-width", "2")
                              .attr("stroke-linecap", "round")
                              .attr("aria-hidden", "true")
                              .children(
                                h.rect
                                  .attr("x", "3")
                                  .attr("y", "5")
                                  .attr("width", "18")
                                  .attr("height", "16")
                                  .attr("rx", "2"),
                                h.path.attr("d", "M8 3v4M16 3v4M3 10h18")
                              ),
                            h.div.children(
                              h.div.class(infoTileLabel).children(t("When")),
                              h.div
                                .class(infoTileValue)
                                .children(t("Thu, 9 July, 18:30"))
                            )
                          ),
                        h.div
                          .class(infoTile)
                          .children(
                            h.svg
                              .class(infoTileIcon)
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
                            h.div.children(
                              h.div.class(infoTileLabel).children(t("Where")),
                              h.div
                                .class(infoTileValue)
                                .children(t("Kostka café, table 4"))
                            )
                          ),
                        h.div
                          .class(infoTile)
                          .children(
                            h.svg
                              .class(infoTileIcon)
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
                                h.path.attr("d", "M4 20c0-3 2.2-5 5-5s5 2 5 5"),
                                h.circle
                                  .attr("cx", "17")
                                  .attr("cy", "9")
                                  .attr("r", "2.5"),
                                h.path.attr(
                                  "d",
                                  "M16 15.2c.3-.1.7-.2 1-.2 2.2 0 4 1.7 4 4"
                                )
                              ),
                            h.div.children(
                              h.div.class(infoTileLabel).children(t("Seats")),
                              h.div
                                .class(infoTileValue)
                                .children(t("2 seats left"))
                            )
                          )
                      ),
                    h.div
                      .class(
                        "mt-4 pt-4 border-t border-border flex gap-[0.9rem] items-center flex-wrap"
                      )
                      .children(
                        h.span
                          .class(
                            "inline-flex items-center gap-[0.45rem] bg-bg-tertiary border border-border rounded-full px-[0.9rem] py-[0.45rem] text-[0.85rem] font-semibold text-foreground-secondary"
                          )
                          .children(
                            h.svg
                              .class("w-3.5 h-3.5 text-secondary")
                              .attr("viewBox", "0 0 24 24")
                              .attr("fill", "none")
                              .attr("stroke", "currentColor")
                              .attr("stroke-width", "2")
                              .attr("stroke-linecap", "round")
                              .attr("aria-hidden", "true")
                              .children(
                                h.path.attr(
                                  "d",
                                  "M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1.5 1.5"
                                ),
                                h.path.attr(
                                  "d",
                                  "M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1.5-1.5"
                                )
                              ),
                            "zagrajmy.net/e/BRASS1"
                          ),
                        h.svg
                          .class(
                            "block w-[74px] h-[74px] flex-none bg-white border border-border rounded-lg p-[7px] box-border [&_path]:fill-warm-800"
                          )
                          .attr("viewBox", "0 0 60 60")
                          .attr("aria-hidden", "true")
                          .children(
                            h.path
                              .attr("fill-rule", "evenodd")
                              .attr("d", "M0 0h15v15H0Zm4 4v7h7V4Z"),
                            h.path
                              .attr("fill-rule", "evenodd")
                              .attr("transform", "translate(45 0)")
                              .attr("d", "M0 0h15v15H0Zm4 4v7h7V4Z"),
                            h.path
                              .attr("fill-rule", "evenodd")
                              .attr("transform", "translate(0 45)")
                              .attr("d", "M0 0h15v15H0Zm4 4v7h7V4Z"),
                            h.path.attr(
                              "d",
                              "M5 5h5v5H5ZM50 5h5v5h-5ZM5 50h5v5H5ZM25 0h5v5h-5ZM35 0h5v5h-5ZM20 5h5v5h-5ZM35 10h5v5h-5ZM25 15h5v5h-5ZM0 20h5v5H0ZM10 20h5v5h-5ZM30 20h5v5h-5ZM45 20h5v5h-5ZM55 20h5v5h-5ZM5 25h5v5H5ZM20 25h5v5h-5ZM40 25h5v5h-5ZM0 30h5v5H0ZM15 30h5v5h-5ZM30 30h5v5h-5ZM50 30h5v5h-5ZM10 35h5v5h-5ZM25 35h5v5h-5ZM45 35h5v5h-5ZM55 35h5v5h-5ZM25 45h5v5h-5ZM35 45h5v5h-5ZM50 45h5v5h-5ZM30 50h5v5h-5ZM45 55h5v5h-5ZM55 50h5v5h-5Z"
                            )
                          ),
                        h.span
                          .class(
                            "text-[0.72rem] text-foreground-muted basis-full"
                          )
                          .children(
                            t(
                              "The same link works as a QR code: just show your screen."
                            )
                          )
                      )
                  ),
                h.div
                  .class("grid gap-3")
                  .attr("aria-hidden", "true")
                  .children(
                    h.span
                      .class("btn btn-primary w-full")
                      .children(t("I'm in!")),
                    h.div
                      .class("card p-5")
                      .children(
                        h.p
                          .class(
                            "text-[0.66rem] font-semibold tracking-[0.1em] uppercase text-foreground-muted mb-[0.6rem]"
                          )
                          .children(t("Participants"), " (3)"),
                        h.div
                          .class("grid gap-[0.4rem]")
                          .children(
                            h.div
                              .class(participantRow)
                              .children(
                                h.span
                                  .class(
                                    "w-[26px] h-[26px] flex-none rounded-full border border-white grid place-items-center text-[0.62rem] font-bold tracking-[0.02em] bg-[#e6d7f2] text-[#5b3a7e]"
                                  )
                                  .children("AN"),
                                "Ala Nowak"
                              ),
                            h.div
                              .class(participantRow)
                              .children(
                                h.span
                                  .class(
                                    "w-[26px] h-[26px] flex-none rounded-full border border-white grid place-items-center text-[0.62rem] font-bold tracking-[0.02em] bg-[#d5e8f2] text-[#2b5a75]"
                                  )
                                  .children("OW"),
                                "Ola Wiśniewska"
                              ),
                            h.div
                              .class(participantRow)
                              .children(
                                h.span
                                  .class(
                                    "w-[26px] h-[26px] flex-none rounded-full border border-white grid place-items-center text-[0.62rem] font-bold tracking-[0.02em] bg-[#d9f0dd] text-[#2d6a3f]"
                                  )
                                  .children("RA"),
                                "Radowit"
                              )
                          )
                      ),
                    h.div
                      .class("card p-5 text-center")
                      .children(
                        h.p
                          .class(
                            "text-[0.66rem] font-semibold tracking-[0.1em] uppercase text-foreground-muted mb-[0.2rem]"
                          )
                          .children(t("Time left until the encounter")),
                        h.div
                          .class("flex justify-center gap-4 mt-[0.35rem]")
                          .children(
                            h.div
                              .class("min-w-[2.2rem]")
                              .children(
                                h.div.class(countdownDigit).children("02"),
                                h.div
                                  .class(countdownUnit)
                                  .children(tc("countdown days", "D"))
                              ),
                            h.div
                              .class("min-w-[2.2rem]")
                              .children(
                                h.div.class(countdownDigit).children("07"),
                                h.div
                                  .class(countdownUnit)
                                  .children(tc("countdown hours", "H"))
                              ),
                            h.div
                              .class("min-w-[2.2rem]")
                              .children(
                                h.div.class(countdownDigit).children("58"),
                                h.div
                                  .class(countdownUnit)
                                  .children(tc("countdown minutes", "M"))
                              ),
                            h.div
                              .class("min-w-[2.2rem]")
                              .children(
                                h.div
                                  .class(countdownDigit)
                                  .children(
                                    h.span
                                      .class("e1-tickstrip")
                                      .children(
                                        h.span.children("42"),
                                        h.span.children("41"),
                                        h.span.children("40"),
                                        h.span.children("39"),
                                        h.span.children("38"),
                                        h.span.children("37"),
                                        h.span.children("36"),
                                        h.span.children("35"),
                                        h.span.children("34"),
                                        h.span.children("33"),
                                        h.span.children("42")
                                      )
                                  ),
                                h.div
                                  .class(countdownUnit)
                                  .children(tc("countdown seconds", "S"))
                              )
                          )
                      )
                  )
              )
          )
      ),
  ];
};
