import { Option, Predicate } from "effect";
import type { Html } from "effect/ui/html";

import type { Translator } from "../../../../ui/i18n.js";
import {
  arrowLeftMini,
  checkCircleMini,
  inboxMini,
  plusMini,
  plusOutline,
} from "../../../../ui/icons.js";
import { HOME_PATH } from "../../../../ui/paths.js";
import { parseFilters, sessionMatches } from "../../../event-page/filters.js";
import type { EventPageFlags } from "../../../event-page/flags.js";
import {
  finishedDays,
  openableSession,
  showsBookmarked,
} from "../../../event-page/schedule-state.js";
import { Icon } from "../../kit/icon.js";
import { IslandSlot } from "../../shell/islands.js";
import { EnrollmentNotices, Hero } from "./hero.js";
import type { FoldDay, ScheduleIslandProps } from "./island-model.js";
import { CardSchedule, CompactSchedule } from "./schedule.js";
import type { ScheduleContext } from "./schedule.js";
import { SessionCard } from "./session-card.js";

export const initialFilters = (flags: EventPageFlags) =>
  parseFilters({
    choices: flags.choices,
    search: flags.query,
    showBookmarked: showsBookmarked(flags),
  });

export const visibleOf = (flags: EventPageFlags) => {
  const filters = initialFilters(flags);

  return new Set(
    flags.sessions
      .filter((session) => sessionMatches({ filters, now: flags.now, session }))
      .map((session) => session.id)
  );
};

const EnrolledBanner = <M>(
  h: Html.H<M>,
  options: Readonly<{ flags: EventPageFlags; t: Translator }>
) => {
  const { flags, t } = options;

  return (
    flags.signedIn &&
    flags.enrolledSessions.length > 0 &&
    h.div
      .class(
        "mb-6 bg-gradient-to-r from-coral-400 to-coral-500 rounded-2xl p-[2px] print:hidden"
      )
      .children(
        h.div
          .class("rounded-2xl p-5 bg-bg-secondary")
          .children(
            h.div
              .class("flex flex-col sm:flex-row sm:items-center gap-4")
              .children(
                h.div
                  .class(
                    "w-12 h-12 bg-coral-100 dark:bg-coral-900/30 rounded-xl flex items-center justify-center shrink-0"
                  )
                  .children(
                    Icon(
                      h,
                      checkCircleMini,
                      "w-6 h-6 text-coral-600 dark:text-coral-400"
                    )
                  ),
                h.div
                  .class("flex-1")
                  .children(
                    h.h3
                      .class("font-semibold text-foreground")
                      .children(
                        t.n(
                          "You're signed up for %(counter)s session!",
                          "You're signed up for %(counter)s sessions!",
                          flags.enrolledSessions.length,
                          { counter: flags.enrolledSessions.length }
                        )
                      ),
                    h.ul
                      .class("text-sm text-foreground-muted")
                      .children(
                        ...flags.enrolledSessions.map((enrolled) =>
                          h.li
                            .key(String(enrolled.id))
                            .children(
                              h.a
                                .attr("href", `?session=${enrolled.id}`)
                                .class(
                                  "font-medium text-foreground underline decoration-dashed decoration-foreground-muted underline-offset-2 hover:decoration-solid"
                                )
                                .attr("aria-haspopup", "dialog")
                                .attr("aria-controls", `session-${enrolled.id}`)
                                .children(enrolled.title),
                              ` · ${enrolled.when}`
                            )
                        )
                      )
                  )
              )
          )
      )
  );
};

const ProposeCta = <M>(
  h: Html.H<M>,
  options: Readonly<{ flags: EventPageFlags; t: Translator }>
) => {
  const { flags, t } = options;

  return (
    flags.hero.isProposalActive &&
    h.div.class("mt-12 text-center print:hidden").children(
      h.div
        .class(
          "inline-flex flex-col items-center p-8 rounded-3xl border border-border bg-linear-135 from-bg-tertiary to-bg-secondary xl:w-[512px] xl:px-16"
        )
        .children(
          h.div
            .class(
              "w-16 h-16 bg-coral-100 dark:bg-coral-900/30 rounded-2xl flex items-center justify-center mb-4 rotate-3"
            )
            .children(Icon(h, plusOutline, "w-8 h-8 text-coral-500")),
          h.h3
            .class("text-xl font-bold mb-2 text-foreground")
            .children(t.t("Want to host a session?")),
          h.p.class("mb-4 max-w-md text-foreground-muted").children(
            ...t
              .t(
                'Got a game you\'re dying to play? <br class="max-xl:hidden" /> Propose your own session and find players!'
              )
              .split('<br class="max-xl:hidden" />')
              .flatMap((part, index) =>
                index === 0
                  ? [part.trim()]
                  : [h.br.class("max-xl:hidden"), part.trim()]
              )
          ),
          h.a
            .attr("href", flags.hero.proposeUrl)
            .class("btn btn-primary text-base")
            .children(t.t("Propose a session"))
        )
    )
  );
};

const ScheduleRegion = <M>(
  h: Html.H<M>,
  options: Readonly<{ context: ScheduleContext; flags: EventPageFlags }>
) => {
  const { context, flags } = options;
  const { t } = context;

  return h.div
    .id("schedule-region")
    .class("scroll-mt-24")
    .children(
      h.div.class("flex items-center justify-between mb-3").children(
        h.div
          .class("flex items-center gap-3")
          .children(
            h.h2
              .class("text-xl font-bold text-foreground")
              .children(t.t("Sessions")),
            h.span
              .class(
                "inline-flex items-center px-2.5 py-0.5 rounded-full text-base translate-y-[.5px] font-semibold bg-coral-100 dark:bg-coral-900/30 text-coral-700 dark:text-coral-400"
              )
              .children(String(flags.sessions.length))
          ),
        flags.hero.isProposalActive &&
          h.a
            .attr("href", flags.hero.proposeUrl)
            .class("btn btn-primary text-sm print:hidden")
            .children(
              Icon(h, plusMini, "w-4 h-4"),
              ` ${t.t("Propose Session")}`
            )
      ),
      flags.sessions.length > 0 && IslandSlot(h, "event-schedule"),
      flags.sessions.length > 0 &&
        (Predicate.isTagged(flags.layout, "Cards")
          ? CardSchedule(h, {
              context,
              days: flags.layout.days,
              slotCount: flags.layout.slotCount,
            })
          : CompactSchedule(h, {
              context,
              days: flags.layout.days,
              grid: flags.layout.rooms,
              view: flags.view,
            }))
    );
};

const PendingProposals = <M>(
  h: Html.H<M>,
  options: Readonly<{ context: ScheduleContext; flags: EventPageFlags }>
) => {
  const { context, flags } = options;
  const { t } = context;

  const wizard = t.t(
    "Superuser magic: you see this without being an organizer of this event."
  );

  return (
    flags.pendingProposals.length > 0 &&
    h.section
      .class("mt-12 time-slot-section print:hidden")
      .attr("data-time-slot", "pending-proposals")
      .attr("aria-labelledby", "pending-proposals-heading")
      .children(
        h.div.class("flex items-center gap-4 mb-4").children(
          h.h2
            .id("pending-proposals-heading")
            .class(
              "inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold bg-warm-200 dark:bg-warm-800/30 text-warm-700 dark:text-warm-400"
            )
            .children(
              Icon(h, inboxMini, "w-4 h-4"),
              t.t("Proposals to review"),
              flags.pendingWizard &&
                h.span
                  .attr("title", wizard)
                  .class("cursor-help")
                  .attr("aria-hidden", "true")
                  .children("🧙")
            ),
          flags.pendingWizard && h.span.class("sr-only").children(wizard),
          h.div.class("h-px grow bg-border"),
          h.span
            .class("text-xs text-foreground-muted")
            .children(
              t.n(
                "%(counter)s waiting",
                "%(counter)s waiting",
                flags.pendingProposals.length,
                { counter: flags.pendingProposals.length }
              )
            )
        ),
        h.div
          .class(
            "session-grid grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-4"
          )
          .children(
            ...flags.pendingProposals.map((session) =>
              SessionCard(h, {
                eventSlug: flags.hero.slug,
                isHidden: false,
                now: flags.now,
                review: {
                  href: `/event/${flags.hero.slug}/session/${session.id}/accept/`,
                  label: t.t("Review proposal %(title)s", {
                    title: session.title,
                  }),
                },
                session,
                t,
              })
            )
          )
      )
  );
};

export const EventPageContent = <M>(
  h: Html.H<M>,
  options: Readonly<{ flags: EventPageFlags; t: Translator }>
) => {
  const { flags, t } = options;

  const context: ScheduleContext = {
    folded: new Set(finishedDays(flags)),
    isLive: flags.hero.isLive,
    isProposalActive: flags.hero.isProposalActive,
    now: flags.now,
    proposeUrl: flags.hero.proposeUrl,
    sessions: new Map(flags.sessions.map((session) => [session.id, session])),
    signedIn: flags.signedIn,
    slug: flags.hero.slug,
    t,
    visible: visibleOf(flags),
  };

  return h.div.children(
    Hero(h, {
      hasEnrollableSessions: flags.hasEnrollableSessions,
      hero: flags.hero,
      t,
    }),
    ...EnrollmentNotices(h, flags.enrollmentNotices),
    EnrolledBanner(h, { flags, t }),
    ScheduleRegion(h, { context, flags }),
    PendingProposals(h, { context, flags }),
    ProposeCta(h, { flags, t }),
    !flags.hero.isUnlisted &&
      h.div.class("mt-8 print:hidden").children(
        h.a
          .attr("href", HOME_PATH)
          .class("btn btn-secondary")
          .children(
            Icon(h, arrowLeftMini, "w-4 h-4"),
            ` ${t.t("Back to Events")}`
          )
      ),
    h.a
      .id("event-print-link")
      .attr("data-event-print", "")
      .attr("href", flags.hero.printUrl)
      .attr("hidden", "")
      .children(t.t("Print-ready schedule"))
  );
};

export const openSessionOf = (flags: EventPageFlags) =>
  Option.flatMap(openableSession(flags, flags.query), (id) =>
    Option.fromNullishOr(flags.sessions.find((session) => session.id === id))
  );

const foldDaysOf = (
  flags: EventPageFlags
): readonly (typeof FoldDay.Type)[] => {
  if (Predicate.isTagged(flags.layout, "Compact")) {
    return flags.layout.days.map((day) => ({
      date: day.day.date,
      endsAt: day.endsAt,
    }));
  }

  const endsAt = new Map(
    flags.sessions.flatMap((session) =>
      Option.match(session.timing, {
        onNone: () => [],
        onSome: (timing) => [[session.id, timing.endsAt] as const],
      })
    )
  );

  return flags.layout.days.map((day) => ({
    date: day.day.date,
    endsAt: Math.max(
      0,
      ...day.slots.flatMap((slot) =>
        slot.sessionIds.map((id) => endsAt.get(id) ?? 0)
      )
    ),
  }));
};

export const scheduleIslandProps = (
  flags: EventPageFlags
): typeof ScheduleIslandProps.Type => ({
  choices: flags.choices,
  foldDays: foldDaysOf(flags),
  hasEnrollableSessions: flags.hasEnrollableSessions,
  isCompact: Predicate.isTagged(flags.layout, "Compact"),
  locale: flags.locale,
  loginUrl: flags.loginUrl,
  now: flags.now,
  openSession: openSessionOf(flags),
  query: flags.query,
  showBookmarked: showsBookmarked(flags),
  signedIn: flags.signedIn,
  slug: flags.hero.slug,
  useParticipantsLabel: flags.hero.useParticipantsLabel,
  view: flags.view,
  visibleCount: visibleOf(flags).size,
});
