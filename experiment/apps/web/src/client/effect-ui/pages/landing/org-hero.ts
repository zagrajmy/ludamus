import type { Html } from "effect/ui/html";

import type { LandingFlags } from "../../../landing/flags.js";
import { audienceSwitch } from "./audience-switch.js";
import type { LandingContext } from "./context.js";

const cardTitle =
  "text-[0.9375rem] font-semibold tracking-[-0.01em] leading-[1.3]";

const cardMeta =
  "mt-1.5 text-[0.8125rem] text-foreground-muted flex flex-wrap gap-x-2 gap-y-1 items-center tabular-nums";

export const orgHero = <M>(
  model: LandingFlags,
  context: LandingContext,
  h: Html.H<M>
) => {
  const { t } = context.translator;

  const t_sheet = t(
    "A caricature of a spreadsheet full of errors, crossed out in red like an editor's proof"
  );

  return [
    h.section
      .class(
        "pt-10 pb-[4.5rem] max-[30rem]:pt-6 group-has-[#aud-gracz:checked]/aud:hidden"
      )
      .attr("aria-labelledby", "landing-hero-heading")
      .children(
        h.div.class("max-w-7xl mx-auto px-4 md:px-6 lg:px-8").children(
          h.div
            .class(
              "ld d1 mb-6 flex justify-end max-[30rem]:justify-center lg:float-right lg:mb-0 lg:ml-8"
            )
            .children(audienceSwitch(context, h)),
          h.h1
            .id("landing-hero-heading")
            .class(
              "ld d2 text-[clamp(2rem,4.6vw,3.25rem)] font-extrabold tracking-[-0.03em] leading-[1.08] max-w-[52rem] text-balance"
            )
            .children(
              t("Event organization"),
              " ",
              h.span
                .class("strike-phrase relative inline-block")
                .children(
                  t("without spreadsheet chaos"),
                  h.svg
                    .attr("viewBox", "0 0 300 24")
                    .attr("preserveAspectRatio", "none")
                    .attr("aria-hidden", "true")
                    .children(
                      h.path
                        .attr(
                          "d",
                          "M6 14 C 80 18, 150 10, 224 14 S 288 12, 295 13"
                        )
                        .attr("stroke-width", "5")
                        .attr("vector-effect", "non-scaling-stroke")
                    )
                )
            ),
          h.p
            .class(
              "ld d3 mt-[1.4rem] text-[clamp(1.05rem,2vw,1.25rem)] text-foreground-secondary max-w-xl"
            )
            .children(
              t(
                "Bring the event. We help set up proposals, programme, enrollment, and the public page in Zagrajmy."
              )
            ),
          h.div
            .class(
              "ld d4 mt-[2.2rem] flex flex-wrap items-center gap-4 max-[26rem]:*:w-full"
            )
            .children(
              h.a
                .class("btn btn-primary")
                .attr(
                  "href",
                  `mailto:${model.contactEmail}?subject=${t("My event in Zagrajmy")}`
                )
                .children(
                  h.span
                    .class("hidden min-[30rem]:inline")
                    .children(t("Run your event with Zagrajmy")),
                  " ",
                  h.span
                    .class("min-[30rem]:hidden")
                    .children(t("Run your event"))
                ),
              " ",
              h.a
                .class("btn btn-secondary")
                .attr("href", model.showcaseUrl)
                .attr("target", "_blank")
                .attr("rel", "noopener")
                .children(t("See a real event's page"))
            ),
          h.div
            .class(
              "ld d5 mt-12 grid grid-cols-[1.08fr_auto_1fr] items-stretch gap-6 max-[56rem]:grid-cols-1 max-[56rem]:gap-5"
            )
            .children(
              h.div.children(
                h.p
                  .class(
                    "text-xs font-semibold tracking-[0.1em] uppercase text-foreground-muted mb-[0.625rem] flex items-center gap-2 after:content-[''] after:h-px after:flex-1 after:bg-border"
                  )
                  .children(
                    h.span.children(
                      t("Before"),
                      h.span
                        .attr("aria-hidden", "true")
                        .children(": program_FINAL_2(1).xlsx")
                    )
                  ),
                h.div
                  .class("relative")
                  .attr("role", "img")
                  .attr("aria-label", t_sheet)
                  .children(
                    h.div
                      .class(
                        "sheet overflow-hidden rounded-md border border-border bg-bg-secondary text-[0.8125rem] tabular-nums"
                      )
                      .children(
                        h.div
                          .class("overflow-x-auto")
                          .children(
                            h.table
                              .attr("aria-hidden", "true")
                              .children(
                                h.colgroup.children(
                                  h.col.class("rowno"),
                                  h.col.class("w-[30%]"),
                                  h.col.class("w-[11%]"),
                                  h.col.class("w-[23%]"),
                                  h.col.class("w-[26%]"),
                                  h.col.class("w-[10%]")
                                ),
                                h.thead.children(
                                  h.tr.children(
                                    h.th.class("rowno"),
                                    h.th.children("A"),
                                    h.th.children("B"),
                                    h.th.children("C"),
                                    h.th.children("D"),
                                    h.th.children("E")
                                  )
                                ),
                                h.tbody.children(
                                  h.tr.children(
                                    h.td.class("rowno").children("1"),
                                    h.td.children(t("Opening talk")),
                                    h.td.children("10:00"),
                                    h.td.children(t("Room A")),
                                    h.td
                                      .class("comm")
                                      .children(t("ok? who confirms")),
                                    h.td
                                  ),
                                  h.tr.children(
                                    h.td.class("rowno").children("2"),
                                    h.td.children(
                                      t("Self-publishing — Piotrek")
                                    ),
                                    h.td.children("10:00"),
                                    h.td
                                      .class("yell shout")
                                      .children(t("room?? CHANGED")),
                                    h.td
                                      .class("comm")
                                      .children(t("asked in chat")),
                                    h.td
                                  ),
                                  h.tr
                                    .class("dup")
                                    .children(
                                      h.td.class("rowno").children("3"),
                                      h.td.children(t("self publishing guide")),
                                      h.td.children("10;00"),
                                      h.td.children(t("Room B")),
                                      h.td
                                        .class("comm")
                                        .children(t("duplicate?")),
                                      h.td.class("err").children(t("#REF!"))
                                    ),
                                  h.tr.children(
                                    h.td.class("rowno").children("4"),
                                    h.td.children(t("Prototyping workshop")),
                                    h.td.children("12:00"),
                                    h.td.children(t("Workshop rm.")),
                                    h.td
                                      .class("shout")
                                      .children(t("12/12 DO NOT ADD")),
                                    h.td
                                  ),
                                  h.tr
                                    .class("dup")
                                    .children(
                                      h.td.class("rowno").children("5"),
                                      h.td.children(t("Prototyping workshop")),
                                      h.td.children("12:00"),
                                      h.td
                                        .class("comm")
                                        .children(t("workshop room??")),
                                      h.td
                                        .class("yell")
                                        .children(t("Ala+Ola+2? see DM")),
                                      h.td
                                    ),
                                  h.tr.children(
                                    h.td.class("rowno").children("6"),
                                    h.td.children(t("Miniature painting")),
                                    h.td.children("15:00"),
                                    h.td.children(t("Room A")),
                                    h.td
                                      .class("selcell")
                                      .children(t("free: 3? 5?")),
                                    h.td
                                  ),
                                  h.tr.children(
                                    h.td.class("rowno").children("7"),
                                    h.td.children(t("Publisher Q&A")),
                                    h.td.children("15:00"),
                                    h.td
                                      .class("err")
                                      .children(t("Room B ⚠ clash")),
                                    h.td
                                      .class("shout")
                                      .children(t("see email 12.02!!")),
                                    h.td.class("err").children(t("#REF!"))
                                  )
                                )
                              )
                          ),
                        h.div
                          .class(
                            "flex gap-px border-t border-border bg-border text-[0.6875rem] text-foreground-secondary"
                          )
                          .attr("aria-hidden", "true")
                          .children(
                            h.span
                              .class(
                                "px-2.5 py-1 whitespace-nowrap bg-bg-tertiary"
                              )
                              .children("program_v7"),
                            " ",
                            h.span
                              .class(
                                "px-2.5 py-1 whitespace-nowrap bg-bg-tertiary"
                              )
                              .children("program_FINAL"),
                            " ",
                            h.span
                              .class(
                                "px-2.5 py-1 whitespace-nowrap bg-bg-secondary font-semibold"
                              )
                              .children("ver_FINAL_2(1)")
                          )
                      ),
                    h.svg
                      .class("strike-big")
                      .attr("viewBox", "0 0 420 300")
                      .attr("preserveAspectRatio", "none")
                      .attr("aria-hidden", "true")
                      .children(
                        h.path
                          .attr(
                            "d",
                            "M 26 278 C 110 236, 208 148, 300 76 S 390 22, 402 14"
                          )
                          .attr("stroke-width", "9")
                          .attr("vector-effect", "non-scaling-stroke")
                      )
                  )
              ),
              h.div
                .class(
                  "self-center text-primary flex items-center justify-center pt-6 max-[56rem]:p-0 max-[56rem]:rotate-90 max-[56rem]:justify-self-center"
                )
                .attr("aria-hidden", "true")
                .children(
                  h.svg
                    .class("w-10 h-10")
                    .attr("viewBox", "0 0 40 40")
                    .attr("fill", "none")
                    .attr("stroke", "currentColor")
                    .attr("stroke-width", "3")
                    .attr("stroke-linecap", "round")
                    .attr("stroke-linejoin", "round")
                    .children(
                      h.path.attr("d", "M6 20 H 32 M 23 11 L 32 20 L 23 29")
                    )
                ),
              h.div.children(
                h.p
                  .class(
                    "text-xs font-semibold tracking-[0.1em] uppercase text-secondary-hover mb-[0.625rem] flex items-center gap-2 after:content-[''] after:h-px after:flex-1 after:bg-border"
                  )
                  .children(t("After: in Zagrajmy")),
                h.div
                  .class("flex flex-col gap-[0.875rem]")
                  .children(
                    h.p
                      .class(
                        "text-sm font-semibold text-foreground-secondary flex flex-wrap gap-x-2 gap-y-1 items-baseline mb-[0.125rem]"
                      )
                      .children(
                        t("Board Game Days 2026"),
                        " ",
                        h.span
                          .class("font-normal text-foreground-muted")
                          .children(t("Sat–Sun, 14–15 March"))
                      ),
                    h.article
                      .class("card px-4 py-[0.875rem]")
                      .children(
                        h.div
                          .class("flex justify-between gap-3 items-start")
                          .children(
                            h.h3.class(cardTitle).children(t("Opening talk")),
                            h.span
                              .class(
                                "inline-flex items-center text-xs font-semibold px-2.5 py-0.5 rounded-full whitespace-nowrap shrink-0 bg-success-bg text-success-text"
                              )
                              .children(t("Accepted"))
                          ),
                        h.p
                          .class(cardMeta)
                          .children(
                            h.span.children("10:00"),
                            h.span.class("text-border").children("·"),
                            h.span.children(t("Room A"))
                          )
                      ),
                    h.article
                      .class("card px-4 py-[0.875rem]")
                      .children(
                        h.div
                          .class("flex justify-between gap-3 items-start")
                          .children(
                            h.h3
                              .class(cardTitle)
                              .children(t("Board game prototyping workshop")),
                            h.span
                              .class(
                                "inline-flex items-center text-xs font-semibold px-2.5 py-0.5 rounded-full whitespace-nowrap shrink-0 bg-bg-tertiary text-foreground-secondary"
                              )
                              .children(t("Full · 12/12"))
                          ),
                        h.p
                          .class(cardMeta)
                          .children(
                            h.span.children("12:00"),
                            h.span.class("text-border").children("·"),
                            h.span.children(t("Workshop room")),
                            h.span.class("text-border").children("·"),
                            h.span
                              .class("text-foreground-secondary")
                              .children("Radowit")
                          ),
                        h.a
                          .class(
                            "mt-2 inline-block text-[0.8125rem] font-medium text-primary-hover hover:underline hover:underline-offset-[3px]"
                          )
                          .attr("href", "#zapisy-grupowe")
                          .children(t("Join the waiting list"))
                      ),
                    h.article
                      .class("card px-4 py-[0.875rem]")
                      .children(
                        h.div
                          .class("flex justify-between gap-3 items-start")
                          .children(
                            h.h3
                              .class(cardTitle)
                              .children(t("Painting miniatures for beginners")),
                            h.span
                              .class(
                                "inline-flex items-center text-xs font-semibold px-2.5 py-0.5 rounded-full whitespace-nowrap shrink-0 bg-secondary-light text-secondary-hover"
                              )
                              .children(t("3 spots free"))
                          ),
                        h.p
                          .class(cardMeta)
                          .children(
                            h.span.children("15:00"),
                            h.span.class("text-border").children("·"),
                            h.span.children(t("Room A"))
                          )
                      )
                  )
              )
            )
        )
      ),
  ];
};
