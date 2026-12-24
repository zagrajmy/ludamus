import { Fragment } from "react";

import type { Convention } from "../generated/Convention";
import type { SiteStats } from "../generated/SiteStats";

import { ContactCta } from "../components/ContactCta";
import { translator } from "../i18n";
import { Shell, type ShellProps } from "../layouts/Shell";

type Props = {
  shell: ShellProps;
  contactEmail: string;
  conventions: Convention[];
  stats: SiteStats;
};

export default function About({ shell, contactEmail, conventions, stats }: Props) {
  const { t, tc } = translator(shell.locale);
  return (
    <Shell shell={shell}>
      <article className="prose dark:prose-invert max-w-3xl mx-auto w-full pt-4 prose-headings:text-foreground prose-headings:tracking-tight prose-h1:font-extrabold prose-h2:font-extrabold prose-lead:text-foreground prose-p:text-foreground-secondary prose-li:text-foreground-secondary prose-a:text-primary prose-a:decoration-primary/40 prose-a:hover:decoration-primary">
        <header>
          <h1>{t("About Zagrajmy")}</h1>
          <p className="lead">
            {t(
              "Zagrajmy is an event programme platform that runs proposals, the schedule, enrollment, and print for organizers of conventions, conferences, and meetups.",
            )}
          </p>
          <p>
            {t(
              "Bring the event. We help set up proposals, programme, enrollment, and the public page in Zagrajmy.",
            )}
          </p>
        </header>
        <section aria-labelledby="about-does">
          <h2 id="about-does">{t("What Zagrajmy does")}</h2>
          <h3>{t("Programme proposals and review")}</h3>
          <p>
            {t(
              "Programme creators send proposals through a form with your own questions. Every proposal lands in one inbox, where your team accepts it, puts it on hold, or rejects it.",
            )}
          </p>
          <h3>{t("Scheduling")}</h3>
          <p>
            {t(
              "You build the grid from tracks, rooms, and time slots. Two programme items in one room at the same time? Zagrajmy highlights the conflict before attendees see it.",
            )}
          </p>
          <h3>{t("The event page")}</h3>
          <p>
            {t(
              "Attendees get one address with the current programme, descriptions, and free seats. A change made in the organizer panel shows up on the page right away.",
            )}
          </p>
          <h3>{t("Enrollment and waiting lists")}</h3>
          <p>
            {t(
              "You set seat limits, and Zagrajmy runs enrollment and the waiting list. When a seat frees up, the next person in line gets it without anyone rewriting a list by hand.",
            )}
          </p>
          <h3>{tc("landing walkthrough step", "Print")}</h3>
          <p>
            {t(
              "The full schedule, day plans, and door cards for every room print straight from the browser. A programme change means a fresh printout instead of an evening of rebuilding files.",
            )}
          </p>
          <h3>{t("Encounters")}</h3>
          <p>
            {t(
              "Players post a game night, send friends one link, and see who's coming and how many seats are left. It takes less time than setting up the board.",
            )}
          </p>
        </section>
        <section aria-labelledby="about-different">
          <h2 id="about-different">{t("What makes Zagrajmy different")}</h2>
          <h3>{t("We set up your event with you")}</h3>
          <p>
            {t(
              "Before you ever see an empty form, we get on a call about how your event works. Then we set up the first version of proposals, rooms, and time slots with you.",
            )}
          </p>
          <h3>{t("Groups stay together on the waiting list")}</h3>
          <p>
            {t(
              "Friends who enroll as a group wait as a group. When enough seats free up, they get them together, and nobody further down the list jumps ahead. Tools that count seats one at a time would split them up the moment one seat opened.",
            )}
          </p>
          <h3>{t("Your spreadsheet is a starting point")}</h3>
          <p>
            {t(
              "If your programme already lives in Google Sheets or Google Forms, we import it instead of making you retype it. A finished programme can also be exported to Konwencik.",
            )}
          </p>
          <h3>{t("Open source, so you can always leave")}</h3>
          <p
            dangerouslySetInnerHTML={{
              __html: t(
                'All of Zagrajmy\'s code is <a href="%(source_url)s">public on GitHub</a> under the AGPL-3.0 license. Your programme is never locked in a closed service: you can take it and run Zagrajmy yourself.',
                { source_url: "https://github.com/zagrajmy/ludamus" },
              ),
            }}
          />
          <h3>{t("Free for attendees and small meetups")}</h3>
          <p>
            {t(
              "Attendees never pay Zagrajmy to enroll, and small meetups and Encounters cost nothing. For conventions and conferences we send a written proposal first, and you decide from there.",
            )}
          </p>
        </section>
        <section aria-labelledby="about-who">
          <h2 id="about-who">{t("Who uses Zagrajmy")}</h2>
          <ul>
            <li>
              {t(
                "Organizers of fan conventions (board games, RPGs, fantasy) with a multi-day programme across many rooms",
              )}
            </li>
            <li>{t("Conference organizers who collect talk proposals and build a room grid")}</li>
            <li>{t("Organizers of meetups and clubs who need an event page with seat limits")}</li>
            <li>
              {t("Programme creators and game masters who submit programme items to an event")}
            </li>
            <li>{t("Attendees who enroll in programme items, alone or with friends")}</li>
            <li>{t("Players who invite others to a game night with an Encounter")}</li>
          </ul>
        </section>
        <section aria-labelledby="about-team">
          <h2 id="about-team">{t("The team behind Zagrajmy")}</h2>
          <p>
            {t(
              "We're Radek and Piotrek. Radek is the one with the guitar, and Piotrek is the one with the tattoos. We both play tabletop roleplaying games and write our own, and Zagrajmy (Polish for “let's play”) is the tool we wanted on both sides of the convention table.",
            )}
          </p>
          <p>
            {t(
              "We first tried to build it in 2020, then other things took over. In June 2025 we picked it back up, starting with enrollment for tabletop game conventions, where the programme still lived in spreadsheets and chat threads. By now it covers everything from the first proposal to the printout on the room door.",
            )}
          </p>
          <p>
            {t(
              "It's still the two of us, plus people who send fixes on GitHub. Write to us, and one of us writes back.",
            )}
          </p>
          <h3>{"Radosław Ganczarek"}</h3>
          <p
            dangerouslySetInnerHTML={{
              __html: t(
                'Radek has been running tabletop RPGs and building software in Python for more than 20 years. In his spare time, he designs small roleplaying games <a href="%(moose_url)s">about Moose</a> and <a href="%(island_url)s">Islands</a>, and sings <a href="%(songs_url)s">nerdy songs on YouTube</a>.',
                {
                  moose_url: "https://radekmg.itch.io/nienazwana-gra-o-losiu",
                  island_url: "https://radekmg.itch.io/island-of-secrets",
                  songs_url: "https://www.youtube.com/@radekmgyt",
                },
              ),
            }}
          />
          <p
            dangerouslySetInnerHTML={{
              __html: t(
                'As seen on his <a href="%(talk_url)s">EuroPython 2019</a> talk on code quality, he keeps the system from becoming a ball of unmaintainable mess.',
                {
                  talk_url:
                    "https://ep2019.europython.eu/conference/talks/TPR8sfu-code-quality-in-python.html",
                },
              ),
            }}
          />
          <ul className="flex flex-wrap gap-x-4 list-none ps-0 [&>li]:my-0 [&>li]:ps-0">
            <li>
              <a href="https://www.youtube.com/@radekmgyt">{"YouTube"}</a>
            </li>
            <li>
              <a href="https://radekmg.itch.io/">{"itch.io"}</a>
            </li>
            <li>
              <a href="https://fancysnake.dev/">{"fancysnake.dev"}</a>
            </li>
            <li>
              <a href="https://github.com/fancysnake">{"GitHub"}</a>
            </li>
            <li>
              <a href="https://www.linkedin.com/in/radoslawganczarek/">{"LinkedIn"}</a>
            </li>
          </ul>
          <h3>{"Piotr Monwid-Olechnowicz"}</h3>
          <p>
            {t(
              "Every story needs a villain, and Piotrek oscillates between asking “Why are we torturing the users?”, “Can we streamline this?”, “Shall we rewrite in Bend?” and shipping large PRs straight to prod during a convention.",
            )}
          </p>
          <p
            dangerouslySetInnerHTML={{
              __html: t(
                'Piotrek also wrote his own games, but he only released one: <a href="%(game_url)s">Why Would You Fight a Dragon?</a> It\'s about violence, change, and sacrifice, like most of his contributions to the system.',
                { game_url: "https://hasparus.itch.io/why-dragon" },
              ),
            }}
          />
          <ul className="flex flex-wrap gap-x-4 list-none ps-0 [&>li]:my-0 [&>li]:ps-0">
            <li>
              <a href="https://haspar.us/">{"haspar.us"}</a>
            </li>
            <li>
              <a href="https://lol.haspar.us/">{"lol.haspar.us"}</a>
            </li>
            <li>
              <a href="https://hasparus.itch.io/">{"itch.io"}</a>
            </li>
            <li>
              <a href="https://bsky.app/profile/haspar.us">{"Bluesky"}</a>
            </li>
            <li>
              <a href="https://github.com/hasparus">{"GitHub"}</a>
            </li>
          </ul>
        </section>
        <section aria-labelledby="about-how">
          <h2 id="about-how">{t("How Zagrajmy works")}</h2>
          <p>{t("You talk directly to us, the people who write the code.")}</p>
          <ol>
            <li>{t("We reply and set up a short call about how your event works.")}</li>
            <li>{t("We set up the first version: proposals, rooms, time slots, the page.")}</li>
            <li>{t("You click through it with us and we publish when you decide it is ready.")}</li>
          </ol>
          <p>
            {t(
              "After that, the event is yours to run from the organizer panel, at its own address on zagrajmy.net. Your next events you create yourself.",
            )}
          </p>
          <div className="not-prose mt-6">
            <ContactCta email={contactEmail} />
          </div>
        </section>
        <section aria-labelledby="about-facts">
          <h2 id="about-facts">{t("Key facts")}</h2>
          <dl className="not-prose text-foreground-secondary [&_a]:text-primary [&_a]:underline [&_a]:decoration-primary/40 border-t border-border [&>div]:grid [&>div]:grid-cols-[minmax(0,11rem)_minmax(0,1fr)] max-sm:[&>div]:grid-cols-1 [&>div]:gap-x-6 [&>div]:gap-y-0.5 [&>div]:py-3 [&>div]:border-b [&>div]:border-border [&_dt]:font-semibold [&_dt]:text-foreground">
            <div>
              <dt>{tc("about key facts", "Name")}</dt>
              <dd>{"Zagrajmy"}</dd>
            </div>
            <div>
              <dt>{tc("about key facts", "Type")}</dt>
              <dd>{t("Open-source event programme platform, set up together with organizers")}</dd>
            </div>
            <div>
              <dt>{tc("about key facts", "Founded")}</dt>
              <dd>{t("2020; relaunched in 2025")}</dd>
            </div>
            <div>
              <dt>{tc("about key facts", "Founders")}</dt>
              <dd>{"Radosław Ganczarek, Piotr Monwid-Olechnowicz"}</dd>
            </div>
            <div>
              <dt>{tc("about key facts", "Headquarters")}</dt>
              <dd>{t("Wrocław, Poland")}</dd>
            </div>
            <div>
              <dt>{tc("about key facts", "Website")}</dt>
              <dd>
                <a href="https://zagrajmy.net/">{"zagrajmy.net"}</a>
              </dd>
            </div>
            <div>
              <dt>{tc("about key facts", "Core offering")}</dt>
              <dd>
                {t(
                  "Running an event's programme: proposals, review, the schedule, the event page, enrollment with waiting lists, and print",
                )}
              </dd>
            </div>
            <div>
              <dt>{tc("about key facts", "Pricing")}</dt>
              <dd>
                {t(
                  "Free for attendees, small meetups, and Encounters; conventions and conferences get a written proposal matched to the event's scale",
                )}
              </dd>
            </div>
            <div>
              <dt>{tc("about key facts", "Contract terms")}</dt>
              <dd>{t("Agreed per event, in writing, before you commit to anything")}</dd>
            </div>
            <div>
              <dt>{tc("about key facts", "Services")}</dt>
              <dd>
                {t(
                  "Event setup, import from Google Sheets and Google Forms, proposal forms, scheduling, event pages, enrollment and waiting lists, print materials, export to Konwencik",
                )}
              </dd>
            </div>
            <div>
              <dt>{tc("about key facts", "Communication")}</dt>
              <dd
                dangerouslySetInnerHTML={{
                  __html: t(
                    'Email at <a href="mailto:%(email)s">%(email)s</a> and a call during setup',
                    { email: contactEmail },
                  ),
                }}
              />
            </div>
            <div>
              <dt>{tc("about key facts", "Languages")}</dt>
              <dd>{t("Polish, English")}</dd>
            </div>
            <div>
              <dt>{tc("about key facts", "Notable clients")}</dt>
              <dd>
                {conventions.map((convention, index) => (
                  <Fragment key={convention.domain}>
                    {index > 0 && ", "}
                    <a href={`https://${convention.domain}/`}>{convention.name}</a>
                  </Fragment>
                ))}
              </dd>
            </div>
            <div>
              <dt>{tc("about key facts", "Events in Zagrajmy")}</dt>
              <dd>{stats.events}</dd>
            </div>
            <div>
              <dt>{tc("about key facts", "Programme items")}</dt>
              <dd>{stats.sessions}</dd>
            </div>
            <div>
              <dt>{tc("about key facts", "Alternatives")}</dt>
              <dd>{t("Spreadsheets with Google Forms, Sessionize, pretalx")}</dd>
            </div>
            <div>
              <dt>{tc("about key facts", "License")}</dt>
              <dd>
                <a href="https://github.com/zagrajmy/ludamus/blob/main/LICENSE">{"AGPL-3.0"}</a>
              </dd>
            </div>
            <div>
              <dt>{tc("about key facts", "Social")}</dt>
              <dd>
                <a href="https://github.com/zagrajmy">{"GitHub"}</a>
              </dd>
            </div>
          </dl>
        </section>
        <section aria-labelledby="about-faq">
          <h2 id="about-faq">{t("Frequently asked questions")}</h2>
          <h3>{t("Is Zagrajmy only for board games and RPGs?")}</h3>
          <p>
            {t(
              "No. It grew out of tabletop game conventions, but talks, workshops, and panels fit the same programme. Rooms, tracks, time slots, and seat limits work the same way for any kind of programme item.",
            )}
          </p>
          <h3>{t("Can I set up an event on my own?")}</h3>
          <p>
            {t(
              "Yes. We set up your first convention or conference with you; after that, you create new events yourself with the Create event button. A game night needs no setup: post it as an Encounter, right away and for free.",
            )}
          </p>
          <h3>{t("How much does it cost?")}</h3>
          <p>
            {t(
              "Small meetups — free. For conventions and conferences we agree on terms matched to the scale of the event; before you decide anything, you get a concrete written proposal.",
            )}
          </p>
          <h3>{t("Do I have to retype everything from spreadsheets?")}</h3>
          <p>
            {t(
              "Zagrajmy can collect session proposals, but it can also import your existing data from Google Sheets. You come in with what you already have instead of starting from an empty table.",
            )}
          </p>
          <h3>{t("Do attendees need an account?")}</h3>
          <p>
            {t(
              "Not to browse the programme. To enroll, usually yes: signing in takes a minute, and a nickname is enough as a name. Organizers can also let attendees enroll without an account.",
            )}
          </p>
          <h3>{t("Can I run Zagrajmy on my own server?")}</h3>
          <p>
            {t(
              "Yes. The code is public on GitHub under the AGPL-3.0 license, so you can run your own copy. If you change it and offer it to others, the license asks you to share those changes too.",
            )}
          </p>
        </section>
      </article>
    </Shell>
  );
}
