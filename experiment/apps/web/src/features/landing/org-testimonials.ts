import { Option } from "effect";
import type { HtmlBuilder } from "foldkit/html";

import type { LandingMessage } from "../../client/landing/message.js";
import type { LandingModel } from "../../client/landing/model.js";
import { avatar } from "../../ui/avatar.js";
import type { PageContext } from "../page-context.js";

type H = HtmlBuilder<LandingMessage>;

export const orgTestimonials = (
  model: LandingModel,
  context: PageContext,
  h: H
) => {
  const { t } = context.translator;

  return [
    h.section(
      [
        h.Class("py-16 group-has-[#aud-gracz:checked]/aud:hidden"),
        h.AriaLabelledBy("quotes-heading"),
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
              [t("Organizers' words")]
            ),
            h.h2(
              [
                h.Id("quotes-heading"),
                h.Class(
                  "reveal text-[clamp(1.6rem,3.4vw,2.3rem)] font-extrabold tracking-[-0.02em] leading-[1.12] max-w-[24ch]"
                ),
              ],
              [t("From the people who shipped a programme with it")]
            ),
            h.div(
              [
                h.Class(
                  "mt-9 grid grid-cols-2 max-[56rem]:grid-cols-1 max-[56rem]:max-w-[40rem] gap-5"
                ),
              ],
              [
                h.figure(
                  [
                    h.Class(
                      "reveal bg-bg-secondary border border-border rounded-[1.1rem] shadow-sm px-6 py-[1.4rem] flex flex-col gap-5"
                    ),
                  ],
                  [
                    h.blockquote(
                      [
                        h.Class(
                          "text-foreground-secondary text-[0.98rem] leading-[1.65] flex-1"
                        ),
                      ],
                      [
                        "Wreszcie system, który jest dobry zarówno w nawigacji od zewnątrz, jak i wprowadzaniu danych od wewnątrz. Prezentacja danych lepsza niż w innych aplikacjach, jest nawet integracja z Konwencikiem. Nic, tylko czekać na więcej zaskakujących bajerów.",
                      ]
                    ),
                    h.figcaption(
                      [
                        h.Class(
                          "flex items-center justify-between gap-3 border-t border-border pt-4 text-[0.82rem] text-foreground-muted"
                        ),
                      ],
                      [
                        h.span([], ["Hory-portier · Kapitularz"]),
                        h.img([
                          h.Src("/static/landing/kapitularz-mark.svg"),
                          h.Alt(""),
                          h.Width("40"),
                          h.Height("32"),
                          h.Loading("lazy"),
                          h.Class(
                            "h-8 w-10 flex-none object-contain opacity-40 brightness-0 dark:invert"
                          ),
                        ]),
                      ]
                    ),
                  ]
                ),
                h.figure(
                  [
                    h.Class(
                      "reveal bg-bg-secondary border border-border rounded-[1.1rem] shadow-sm px-6 py-[1.4rem] flex flex-col gap-5"
                    ),
                  ],
                  [
                    h.blockquote(
                      [
                        h.Class(
                          "text-foreground-secondary text-[0.98rem] leading-[1.65] flex-1"
                        ),
                      ],
                      [
                        "Teraz używam Zagrajmy po raz pierwszy w sposób docelowy, czyli klepanie programu, i choć wcześniej lekko się obawiałam, czy ogarnę i czy będzie działać, to TAK, jest spoczi pod kątem experience!",
                      ]
                    ),
                    h.figcaption(
                      [
                        h.Class(
                          "flex items-center justify-between gap-3 border-t border-border pt-4 text-[0.82rem] text-foreground-muted"
                        ),
                      ],
                      [
                        h.span([], ["Gosia · Kapitularz"]),
                        h.img([
                          h.Src("/static/landing/kapitularz-mark.svg"),
                          h.Alt(""),
                          h.Width("40"),
                          h.Height("32"),
                          h.Loading("lazy"),
                          h.Class(
                            "h-8 w-10 flex-none object-contain opacity-40 brightness-0 dark:invert"
                          ),
                        ]),
                      ]
                    ),
                  ]
                ),
                h.figure(
                  [
                    h.Class(
                      "reveal bg-bg-secondary border border-border rounded-[1.1rem] shadow-sm px-6 py-[1.4rem] flex flex-col gap-5"
                    ),
                  ],
                  [
                    h.blockquote(
                      [
                        h.Class(
                          "text-foreground-secondary text-[0.98rem] leading-[1.65] flex-1"
                        ),
                      ],
                      [
                        "Aplikacja idealnie sprawdziła się przy obsłudze kolosalnej skali wydarzenia: ponad 900 godzin programu, w tym licznych prelekcji, paneli, warsztatów i atrakcji, a także przy koordynacji prelegentów, gości czy sal.",
                      ]
                    ),
                    h.figcaption(
                      [
                        h.Class(
                          "flex items-center justify-between gap-3 border-t border-border pt-4 text-[0.82rem] text-foreground-muted"
                        ),
                      ],
                      [
                        h.span([], ["Sowa · Kapitularz"]),
                        h.img([
                          h.Src("/static/landing/kapitularz-mark.svg"),
                          h.Alt(""),
                          h.Width("40"),
                          h.Height("32"),
                          h.Loading("lazy"),
                          h.Class(
                            "h-8 w-10 flex-none object-contain opacity-40 brightness-0 dark:invert"
                          ),
                        ]),
                      ]
                    ),
                  ]
                ),
                h.figure(
                  [
                    h.Class(
                      "reveal bg-bg-secondary border border-border rounded-[1.1rem] shadow-sm px-6 py-[1.4rem] flex flex-col gap-5"
                    ),
                  ],
                  [
                    h.blockquote(
                      [
                        h.Class(
                          "text-foreground-secondary text-[0.98rem] leading-[1.65] flex-1"
                        ),
                      ],
                      [
                        "Widzę jaki potencjał i pomoc jest w takiej aplikacji. Fajna sprawa. Wcześniej wszystko analogowo było. Pewnie trzeba by trzymać większy reżim w pewnych sprawach przy wprowadzaniu danych, jest kilka rzeczy których nie do końca czuję, ale wygoda jest.",
                      ]
                    ),
                    h.figcaption(
                      [
                        h.Class(
                          "flex items-center justify-between gap-3 border-t border-border pt-4 text-[0.82rem] text-foreground-muted"
                        ),
                      ],
                      [
                        h.span(
                          [h.Class("flex items-center gap-1.25 dark:gap-1.5")],
                          [
                            h.span(
                              [
                                h.AriaHidden(true),
                                h.Class(
                                  "rounded-full dark:outline dark:outline-border"
                                ),
                              ],
                              [
                                avatar(
                                  {
                                    person: {
                                      avatarUrl: Option.some(
                                        "/static/landing/mamert.webp"
                                      ),
                                      name: "Mamert",
                                    },
                                    size: "size-6",
                                    translator: context.translator,
                                  },
                                  h
                                ),
                              ]
                            ),
                            " ",
                            h.span([], ["Mamert · Bachanalia Fantastyczne"]),
                          ]
                        ),
                        h.img([
                          h.Src("/static/landing/bachanalia-mark.svg"),
                          h.Alt(""),
                          h.Width("40"),
                          h.Height("32"),
                          h.Loading("lazy"),
                          h.Class(
                            "h-8 w-10 flex-none object-contain opacity-40 brightness-0 dark:invert"
                          ),
                        ]),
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
