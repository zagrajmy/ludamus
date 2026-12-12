import { LandingStore } from "@zagrajmy/core/ports/landing-store";
import { Effect } from "effect";
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

import { LinkedText } from "../client/effect-ui/kit/text.js";
import { contactEmail, loadConventions } from "../server/pages/landing.js";
import { rootOrigin } from "../server/request-context.js";
import type { Translator } from "../ui/i18n.js";
import { redirect, route, show } from "./page.js";

type AboutFlags = Readonly<{
  conventions: readonly Readonly<{ domain: string; name: string }>[];
  eventCount: number;
  sessionCount: number;
}>;

const lead =
  "Zagrajmy is an event programme platform that runs proposals, the schedule, enrollment, and print for organizers of conventions, conferences, and meetups.";

type Topic = readonly [heading: string, body: string];

const Topics = <M>(h: Html.H<M>, items: readonly Topic[]) =>
  items.flatMap(([heading, body]) => [
    h.h3.children(heading),
    h.p.children(body),
  ]);

const Section = <M, C extends View.Children<M>>(
  h: Html.H<M>,
  options: Readonly<{ children: C; heading: string; id: string }>
) =>
  h.section
    .attr("aria-labelledby", options.id)
    .children(h.h2.id(options.id).children(options.heading), options.children);

const LinkList = <M>(
  h: Html.H<M>,
  links: readonly (readonly [string, string])[]
) =>
  h.ul
    .class("flex flex-wrap gap-x-4 list-none ps-0 [&>li]:my-0 [&>li]:ps-0")
    .children(
      links.map(([href, label]) =>
        h.li.key(href).children(h.a.attr("href", href).children(label))
      )
    );

const Fact = <M>(h: Html.H<M>, term: string, definition: View.Input<M>) =>
  h.div.key(term).children(h.dt.children(term), h.dd.children(definition));

const factContext = "about key facts";

const WhatItDoes = <M>(h: Html.H<M>, { t, tc }: Translator) =>
  Section(h, {
    children: Topics(h, [
      [
        t("Programme proposals and review"),
        t(
          "Programme creators send proposals through a form with your own questions. Every proposal lands in one inbox, where your team accepts it, puts it on hold, or rejects it."
        ),
      ],
      [
        t("Scheduling"),
        t(
          "You build the grid from tracks, rooms, and time slots. Two programme items in one room at the same time? Zagrajmy highlights the conflict before attendees see it."
        ),
      ],
      [
        t("The event page"),
        t(
          "Attendees get one address with the current programme, descriptions, and free seats. A change made in the organizer panel shows up on the page right away."
        ),
      ],
      [
        t("Enrollment and waiting lists"),
        t(
          "You set seat limits, and Zagrajmy runs enrollment and the waiting list. When a seat frees up, the next person in line gets it without anyone rewriting a list by hand."
        ),
      ],
      [
        tc("landing walkthrough step", "Print"),
        t(
          "The full schedule, day plans, and door cards for every room print straight from the browser. A programme change means a fresh printout instead of an evening of rebuilding files."
        ),
      ],
      [
        t("Encounters"),
        t(
          "Players post a game night, send friends one link, and see who's coming and how many seats are left. It takes less time than setting up the board."
        ),
      ],
    ]),
    heading: t("What Zagrajmy does"),
    id: "about-does",
  });

const WhatIsDifferent = <M>(h: Html.H<M>, { t }: Translator) =>
  Section(h, {
    children: [
      ...Topics(h, [
        [
          t("We set up your event with you"),
          t(
            "Before you ever see an empty form, we get on a call about how your event works. Then we set up the first version of proposals, rooms, and time slots with you."
          ),
        ],
        [
          t("Groups stay together on the waiting list"),
          t(
            "Friends who enroll as a group wait as a group. When enough seats free up, they get them together, and nobody further down the list jumps ahead. Tools that count seats one at a time would split them up the moment one seat opened."
          ),
        ],
        [
          t("Your spreadsheet is a starting point"),
          t(
            "If your programme already lives in Google Sheets or Google Forms, we import it instead of making you retype it. A finished programme can also be exported to Konwencik."
          ),
        ],
      ]),
      h.h3.children(t("Open source, so you can always leave")),
      h.p.children(
        LinkedText(
          h,
          t(
            'All of Zagrajmy\'s code is <a href="%(source_url)s">public on GitHub</a> under the AGPL-3.0 license. Your programme is never locked in a closed service: you can take it and run Zagrajmy yourself.',
            { source_url: "https://github.com/zagrajmy/ludamus" }
          )
        )
      ),
      ...Topics(h, [
        [
          t("Free for attendees and small meetups"),
          t(
            "Attendees never pay Zagrajmy to enroll, and small meetups and Encounters cost nothing. For conventions and conferences we send a written proposal first, and you decide from there."
          ),
        ],
      ]),
    ],
    heading: t("What makes Zagrajmy different"),
    id: "about-different",
  });

const WhoUsesIt = <M>(h: Html.H<M>, { t }: Translator) =>
  Section(h, {
    children: [
      h.ul.children(
        [
          t(
            "Organizers of fan conventions (board games, RPGs, fantasy) with a multi-day programme across many rooms"
          ),
          t(
            "Conference organizers who collect talk proposals and build a room grid"
          ),
          t(
            "Organizers of meetups and clubs who need an event page with seat limits"
          ),
          t(
            "Programme creators and game masters who submit programme items to an event"
          ),
          t("Attendees who enroll in programme items, alone or with friends"),
          t("Players who invite others to a game night with an Encounter"),
        ].map((item) => h.li.children(item))
      ),
    ],
    heading: t("Who uses Zagrajmy"),
    id: "about-who",
  });

const Team = <M>(h: Html.H<M>, { t }: Translator) =>
  Section(h, {
    children: [
      h.p.children(
        t(
          "We're Radek and Piotrek. Radek is the one with the guitar, and Piotrek is the one with the tattoos. We both play tabletop roleplaying games and write our own, and Zagrajmy (Polish for “let's play”) is the tool we wanted on both sides of the convention table."
        )
      ),
      h.p.children(
        t(
          "We first tried to build it in 2020, then other things took over. In June 2025 we picked it back up, starting with enrollment for tabletop game conventions, where the programme still lived in spreadsheets and chat threads. By now it covers everything from the first proposal to the printout on the room door."
        )
      ),
      h.p.children(
        t(
          "It's still the two of us, plus people who send fixes on GitHub. Write to us, and one of us writes back."
        )
      ),
      h.h3.children("Radosław Ganczarek"),
      h.p.children(
        LinkedText(
          h,
          t(
            'Radek has been running tabletop RPGs and building software in Python for more than 20 years. In his spare time, he designs small roleplaying games <a href="%(moose_url)s">about Moose</a> and <a href="%(island_url)s">Islands</a>, and sings <a href="%(songs_url)s">nerdy songs on YouTube</a>.',
            {
              island_url: "https://radekmg.itch.io/island-of-secrets",
              moose_url: "https://radekmg.itch.io/nienazwana-gra-o-losiu",
              songs_url: "https://www.youtube.com/@radekmgyt",
            }
          )
        )
      ),
      h.p.children(
        LinkedText(
          h,
          t(
            'As seen on his <a href="%(talk_url)s">EuroPython 2019</a> talk on code quality, he keeps the system from becoming a ball of unmaintainable mess.',
            {
              talk_url:
                "https://ep2019.europython.eu/conference/talks/TPR8sfu-code-quality-in-python.html",
            }
          )
        )
      ),
      LinkList(h, [
        ["https://www.youtube.com/@radekmgyt", "YouTube"],
        ["https://radekmg.itch.io/", "itch.io"],
        ["https://fancysnake.dev/", "fancysnake.dev"],
        ["https://github.com/fancysnake", "GitHub"],
        ["https://www.linkedin.com/in/radoslawganczarek/", "LinkedIn"],
      ]),
      h.h3.children("Piotr Monwid-Olechnowicz"),
      h.p.children(
        t(
          "Every story needs a villain, and Piotrek oscillates between asking “Why are we torturing the users?”, “Can we streamline this?”, “Shall we rewrite in Bend?” and shipping large PRs straight to prod during a convention."
        )
      ),
      h.p.children(
        LinkedText(
          h,
          t(
            'Piotrek also wrote his own games, but he only released one: <a href="%(game_url)s">Why Would You Fight a Dragon?</a> It\'s about violence, change, and sacrifice, like most of his contributions to the system.',
            { game_url: "https://hasparus.itch.io/why-dragon" }
          )
        )
      ),
      LinkList(h, [
        ["https://haspar.us/", "haspar.us"],
        ["https://lol.haspar.us/", "lol.haspar.us"],
        ["https://hasparus.itch.io/", "itch.io"],
        ["https://bsky.app/profile/haspar.us", "Bluesky"],
        ["https://github.com/hasparus", "GitHub"],
      ]),
    ],
    heading: t("The team behind Zagrajmy"),
    id: "about-team",
  });

const HowItWorks = <M>(h: Html.H<M>, flags: AboutFlags, { t }: Translator) =>
  Section(h, {
    children: [
      h.p.children(
        t("You talk directly to us, the people who write the code.")
      ),
      h.ol.children(
        [
          t("We reply and set up a short call about how your event works."),
          t(
            "We set up the first version: proposals, rooms, time slots, the page."
          ),
          t(
            "You click through it with us and we publish when you decide it is ready."
          ),
        ].map((item) => h.li.children(item))
      ),
      h.p.children(
        t(
          "After that, the event is yours to run from the organizer panel, at its own address on zagrajmy.net. Your next events you create yourself."
        )
      ),
      h.div.class("not-prose mt-6").children(
        h.div.class("flex flex-wrap items-stretch gap-3").children(
          h.a
            .class("btn btn-primary max-sm:grow max-sm:min-h-12")
            .attr(
              "href",
              `mailto:${contactEmail}?subject=${encodeURIComponent(t("My event in Zagrajmy"))}`
            )
            .children(
              h.span
                .class("max-sm:hidden")
                .children(t("Run your event with Zagrajmy")),
              h.span.class("sm:hidden").children(t("Run your event"))
            ),
          h.code.class("self-center text-[0.9375rem]").children(contactEmail)
        )
      ),
    ],
    heading: t("How Zagrajmy works"),
    id: "about-how",
  });

const KeyFacts = <M>(
  h: Html.H<M>,
  flags: AboutFlags,
  translator: Translator
) => {
  const { t, tc } = translator;

  const fact = (term: string, definition: View.Input<M>) =>
    Fact(h, tc(factContext, term), definition);

  return Section(h, {
    children: [
      h.dl
        .class(
          "not-prose text-foreground-secondary [&_a]:text-primary [&_a]:underline [&_a]:decoration-primary/40 border-t border-border [&>div]:grid [&>div]:grid-cols-[minmax(0,11rem)_minmax(0,1fr)] max-sm:[&>div]:grid-cols-1 [&>div]:gap-x-6 [&>div]:gap-y-0.5 [&>div]:py-3 [&>div]:border-b [&>div]:border-border [&_dt]:font-semibold [&_dt]:text-foreground"
        )
        .children(
          fact("Name", "Zagrajmy"),
          fact(
            "Type",
            t(
              "Open-source event programme platform, set up together with organizers"
            )
          ),
          fact("Founded", t("2020; relaunched in 2025")),
          fact("Founders", "Radosław Ganczarek, Piotr Monwid-Olechnowicz"),
          fact("Headquarters", t("Wrocław, Poland")),
          fact(
            "Website",
            h.a.attr("href", "https://zagrajmy.net/").children("zagrajmy.net")
          ),
          fact(
            "Core offering",
            t(
              "Running an event's programme: proposals, review, the schedule, the event page, enrollment with waiting lists, and print"
            )
          ),
          fact(
            "Pricing",
            t(
              "Free for attendees, small meetups, and Encounters; conventions and conferences get a written proposal matched to the event's scale"
            )
          ),
          fact(
            "Contract terms",
            t("Agreed per event, in writing, before you commit to anything")
          ),
          fact(
            "Services",
            t(
              "Event setup, import from Google Sheets and Google Forms, proposal forms, scheduling, event pages, enrollment and waiting lists, print materials, export to Konwencik"
            )
          ),
          fact(
            "Communication",
            LinkedText(
              h,
              t(
                'Email at <a href="mailto:%(email)s">%(email)s</a> and a call during setup',
                { email: contactEmail }
              )
            )
          ),
          fact("Languages", t("Polish, English")),
          flags.conventions.length > 0 &&
            fact(
              "Notable clients",
              flags.conventions.flatMap((convention, index) => [
                h.a
                  .attr("href", `https://${convention.domain}/`)
                  .children(convention.name),
                index < flags.conventions.length - 1 ? ", " : "",
              ])
            ),
          fact("Events in Zagrajmy", String(flags.eventCount)),
          fact("Programme items", String(flags.sessionCount)),
          fact(
            "Alternatives",
            t("Spreadsheets with Google Forms, Sessionize, pretalx")
          ),
          fact(
            "License",
            h.a
              .attr(
                "href",
                "https://github.com/zagrajmy/ludamus/blob/main/LICENSE"
              )
              .children("AGPL-3.0")
          ),
          fact(
            "Social",
            h.a.attr("href", "https://github.com/zagrajmy").children("GitHub")
          )
        ),
    ],
    heading: t("Key facts"),
    id: "about-facts",
  });
};

const Faq = <M>(h: Html.H<M>, { t }: Translator) =>
  Section(h, {
    children: Topics(h, [
      [
        t("Is Zagrajmy only for board games and RPGs?"),
        t(
          "No. It grew out of tabletop game conventions, but talks, workshops, and panels fit the same programme. Rooms, tracks, time slots, and seat limits work the same way for any kind of programme item."
        ),
      ],
      [
        t("Can I set up an event on my own?"),
        t(
          "Yes. We set up your first convention or conference with you; after that, you create new events yourself with the Create event button. A game night needs no setup: post it as an Encounter, right away and for free."
        ),
      ],
      [
        t("How much does it cost?"),
        t(
          "Small meetups — free. For conventions and conferences we agree on terms matched to the scale of the event; before you decide anything, you get a concrete written proposal."
        ),
      ],
      [
        t("Do I have to retype everything from spreadsheets?"),
        t(
          "Zagrajmy can collect session proposals, but it can also import your existing data from Google Sheets. You come in with what you already have instead of starting from an empty table."
        ),
      ],
      [
        t("Do attendees need an account?"),
        t(
          "Not to browse the programme. To enroll, usually yes: signing in takes a minute, and a nickname is enough as a name. Organizers can also let attendees enroll without an account."
        ),
      ],
      [
        t("Can I run Zagrajmy on my own server?"),
        t(
          "Yes. The code is public on GitHub under the AGPL-3.0 license, so you can run your own copy. If you change it and offer it to others, the license asks you to share those changes too."
        ),
      ],
    ]),
    heading: t("Frequently asked questions"),
    id: "about-faq",
  });

const AboutContent = <M>(
  h: Html.H<M>,
  flags: AboutFlags,
  translator: Translator
) => {
  const { t } = translator;

  return h.article
    .class(
      "prose dark:prose-invert max-w-3xl mx-auto w-full pt-4 prose-headings:text-foreground prose-headings:tracking-tight prose-h1:font-extrabold prose-h2:font-extrabold prose-lead:text-foreground prose-p:text-foreground-secondary prose-li:text-foreground-secondary prose-a:text-primary prose-a:decoration-primary/40 prose-a:hover:decoration-primary"
    )
    .children(
      h.header.children(
        h.h1.children(t("About Zagrajmy")),
        h.p.class("lead").children(t(lead)),
        h.p.children(
          t(
            "Bring the event. We help set up proposals, programme, enrollment, and the public page in Zagrajmy."
          )
        )
      ),
      WhatItDoes(h, translator),
      WhatIsDifferent(h, translator),
      WhoUsesIt(h, translator),
      Team(h, translator),
      HowItWorks(h, flags, translator),
      KeyFacts(h, flags, translator),
      Faq(h, translator)
    );
};

export const aboutRoutes = [
  route({
    method: "GET",
    path: "/about/",
    respond: (context) =>
      Effect.gen(function* about() {
        if (!context.isRootSphere) {
          return redirect(`${rootOrigin(context)}/about/`, [], 301);
        }

        const stats = yield* (yield* LandingStore).stats;

        const flags: AboutFlags = {
          conventions: yield* loadConventions(context),
          eventCount: stats.events,
          sessionCount: stats.sessions,
        };

        return show({
          _tag: "Site",
          head: {
            description: context.translator.t(lead),
            title: {
              name: context.translator.t("About Zagrajmy"),
              sphereSuffix: false,
            },
          },
          layout: "contained",
          view: (h, { t }) => AboutContent(h, flags, t),
        });
      }),
  }),
];
