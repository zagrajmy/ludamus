import { Option } from "effect";
import type { Html } from "effect/ui/html";

import type { LandingFlags } from "../../../landing/flags.js";
import { Avatar } from "../../kit/avatar.js";
import type { LandingContext } from "./context.js";

export const orgTestimonials = <M>(
  model: LandingFlags,
  context: LandingContext,
  h: Html.H<M>
) => {
  const { t } = context.translator;

  return [
    h.section
      .class("py-16 group-has-[#aud-gracz:checked]/aud:hidden")
      .attr("aria-labelledby", "quotes-heading")
      .children(
        h.div.class("max-w-7xl mx-auto px-4 md:px-6 lg:px-8").children(
          h.p
            .class(
              "reveal text-[0.78rem] font-bold tracking-[0.11em] uppercase text-foreground-muted mb-3"
            )
            .children(t("Organizers' words")),
          h.h2
            .id("quotes-heading")
            .class(
              "reveal text-[clamp(1.6rem,3.4vw,2.3rem)] font-extrabold tracking-[-0.02em] leading-[1.12] max-w-[24ch]"
            )
            .children(t("From the people who shipped a programme with it")),
          h.div
            .class(
              "mt-9 grid grid-cols-2 max-[56rem]:grid-cols-1 max-[56rem]:max-w-[40rem] gap-5"
            )
            .children(
              h.figure
                .class(
                  "reveal bg-bg-secondary border border-border rounded-[1.1rem] shadow-sm px-6 py-[1.4rem] flex flex-col gap-5"
                )
                .children(
                  h.blockquote
                    .class(
                      "text-foreground-secondary text-[0.98rem] leading-[1.65] flex-1"
                    )
                    .children(
                      "Wreszcie system, który jest dobry zarówno w nawigacji od zewnątrz, jak i wprowadzaniu danych od wewnątrz. Prezentacja danych lepsza niż w innych aplikacjach, jest nawet integracja z Konwencikiem. Nic, tylko czekać na więcej zaskakujących bajerów."
                    ),
                  h.figcaption
                    .class(
                      "flex items-center justify-between gap-3 border-t border-border pt-4 text-[0.82rem] text-foreground-muted"
                    )
                    .children(
                      h.span.children("Hory-portier · Kapitularz"),
                      h.img
                        .attr("src", "/static/landing/kapitularz-mark.svg")
                        .attr("alt", "")
                        .attr("width", "40")
                        .attr("height", "32")
                        .attr("loading", "lazy")
                        .class(
                          "h-8 w-10 flex-none object-contain opacity-40 brightness-0 dark:invert"
                        )
                    )
                ),
              h.figure
                .class(
                  "reveal bg-bg-secondary border border-border rounded-[1.1rem] shadow-sm px-6 py-[1.4rem] flex flex-col gap-5"
                )
                .children(
                  h.blockquote
                    .class(
                      "text-foreground-secondary text-[0.98rem] leading-[1.65] flex-1"
                    )
                    .children(
                      "Teraz używam Zagrajmy po raz pierwszy w sposób docelowy, czyli klepanie programu, i choć wcześniej lekko się obawiałam, czy ogarnę i czy będzie działać, to TAK, jest spoczi pod kątem experience!"
                    ),
                  h.figcaption
                    .class(
                      "flex items-center justify-between gap-3 border-t border-border pt-4 text-[0.82rem] text-foreground-muted"
                    )
                    .children(
                      h.span.children("Gosia · Kapitularz"),
                      h.img
                        .attr("src", "/static/landing/kapitularz-mark.svg")
                        .attr("alt", "")
                        .attr("width", "40")
                        .attr("height", "32")
                        .attr("loading", "lazy")
                        .class(
                          "h-8 w-10 flex-none object-contain opacity-40 brightness-0 dark:invert"
                        )
                    )
                ),
              h.figure
                .class(
                  "reveal bg-bg-secondary border border-border rounded-[1.1rem] shadow-sm px-6 py-[1.4rem] flex flex-col gap-5"
                )
                .children(
                  h.blockquote
                    .class(
                      "text-foreground-secondary text-[0.98rem] leading-[1.65] flex-1"
                    )
                    .children(
                      "Aplikacja idealnie sprawdziła się przy obsłudze kolosalnej skali wydarzenia: ponad 900 godzin programu, w tym licznych prelekcji, paneli, warsztatów i atrakcji, a także przy koordynacji prelegentów, gości czy sal."
                    ),
                  h.figcaption
                    .class(
                      "flex items-center justify-between gap-3 border-t border-border pt-4 text-[0.82rem] text-foreground-muted"
                    )
                    .children(
                      h.span.children("Sowa · Kapitularz"),
                      h.img
                        .attr("src", "/static/landing/kapitularz-mark.svg")
                        .attr("alt", "")
                        .attr("width", "40")
                        .attr("height", "32")
                        .attr("loading", "lazy")
                        .class(
                          "h-8 w-10 flex-none object-contain opacity-40 brightness-0 dark:invert"
                        )
                    )
                ),
              h.figure
                .class(
                  "reveal bg-bg-secondary border border-border rounded-[1.1rem] shadow-sm px-6 py-[1.4rem] flex flex-col gap-5"
                )
                .children(
                  h.blockquote
                    .class(
                      "text-foreground-secondary text-[0.98rem] leading-[1.65] flex-1"
                    )
                    .children(
                      "Widzę jaki potencjał i pomoc jest w takiej aplikacji. Fajna sprawa. Wcześniej wszystko analogowo było. Pewnie trzeba by trzymać większy reżim w pewnych sprawach przy wprowadzaniu danych, jest kilka rzeczy których nie do końca czuję, ale wygoda jest."
                    ),
                  h.figcaption
                    .class(
                      "flex items-center justify-between gap-3 border-t border-border pt-4 text-[0.82rem] text-foreground-muted"
                    )
                    .children(
                      h.span
                        .class("flex items-center gap-1.25 dark:gap-1.5")
                        .children(
                          h.span
                            .attr("aria-hidden", "true")
                            .class(
                              "rounded-full dark:outline dark:outline-border"
                            )
                            .children(
                              Avatar(h, {
                                isImageBroken: false,
                                onImageError: undefined,
                                person: {
                                  avatarUrl: Option.some(
                                    "/static/landing/mamert.webp"
                                  ),
                                  name: "Mamert",
                                },
                                size: "size-6",
                              })
                            ),
                          " ",
                          h.span.children("Mamert · Bachanalia Fantastyczne")
                        ),
                      h.img
                        .attr("src", "/static/landing/bachanalia-mark.svg")
                        .attr("alt", "")
                        .attr("width", "40")
                        .attr("height", "32")
                        .attr("loading", "lazy")
                        .class(
                          "h-8 w-10 flex-none object-contain opacity-40 brightness-0 dark:invert"
                        )
                    )
                )
            )
        )
      ),
  ];
};
