import { Option, Predicate } from "effect";
import type { Html } from "effect/ui/html";

import {
  bookmarkOutline,
  bookmarkSolid,
} from "../../../../ui/bookmark-icons.js";
import type { Translator } from "../../../../ui/i18n.js";
import { chevronDownMini, plusMini } from "../../../../ui/icons.js";
import { availabilityAt, isEnded } from "../../../event-page/filters.js";
import type {
  CardDay,
  LedgerDay,
  LedgerTile,
  RoomGrid,
  RoomRow,
  RoomTile,
  ScheduleDay,
  ScheduleView,
  SessionView,
} from "../../../event-page/flags.js";
import { Icon } from "../../kit/icon.js";
import { RawHtml } from "../../kit/raw-html.js";
import {
  openDetailsLabel,
  PersonAvatar,
  SessionCard,
  sessionAttributes,
} from "./session-card.js";

const MINUTE_MS = 60_000;

export type ScheduleContext = Readonly<{
  folded: ReadonlySet<string>;
  isLive: boolean;
  isProposalActive: boolean;
  now: number;
  proposeUrl: string;
  sessions: ReadonlyMap<number, SessionView>;
  signedIn: boolean;
  slug: string;
  t: Translator;
  visible: ReadonlySet<number>;
}>;

export const DayFoldToggle = <M>(
  h: Html.H<M>,
  options: Readonly<{
    bar?: number;
    controls?: string;
    day: ScheduleDay;
    extraClass: string;
    isFolded: boolean;
  }>
) =>
  h.button
    .attr("type", "button")
    .attr(
      "data-room-lanes-day-current",
      options.bar === undefined ? undefined : ""
    )
    .attr(
      "data-fold-day",
      options.bar === undefined ? undefined : String(options.bar)
    )
    .class(
      "items-center gap-2 rounded-md px-2 py-1 text-left text-sm font-bold uppercase tracking-wide text-foreground-secondary transition-colors hover:bg-foreground/5 hover:text-foreground active:scale-100!",
      options.extraClass
    )
    .attr("data-day-fold", "")
    .attr("aria-controls", options.controls)
    .attr("aria-expanded", options.isFolded ? "false" : "true")
    .children(
      h.span
        .class("flex items-baseline gap-2")
        .children(
          h.span.attr("data-day-name", "").children(options.day.name),
          " ",
          h.span
            .class(
              "text-xs font-medium normal-case tracking-normal text-foreground-muted"
            )
            .attr("data-day-date", "")
            .children(options.day.dateLabel)
        ),
      h.span
        .class("day-fold-chevron ms-auto text-foreground-muted print:hidden")
        .children(Icon(h, chevronDownMini, "w-4 h-4"))
    );

const DayHeader = <M>(
  h: Html.H<M>,
  options: Readonly<{ day: ScheduleDay; dayCount: number; isFolded: boolean }>
) =>
  h.h3
    .class(
      "mb-2 border-b border-border pb-1 text-sm font-bold uppercase tracking-wide text-foreground-secondary print:break-after-avoid"
    )
    .children(
      options.dayCount > 1
        ? DayFoldToggle(h, {
            controls: options.day.panelId,
            day: options.day,
            extraClass: "flex w-full",
            isFolded: options.isFolded,
          })
        : h.span
            .class("flex items-baseline gap-2 px-2 pb-1")
            .children(
              options.day.name,
              " ",
              h.span
                .class(
                  "text-xs font-medium normal-case tracking-normal text-foreground-muted"
                )
                .children(options.day.dateLabel)
            )
    );

const NowMarker = <M>(h: Html.H<M>, extraClass: string, t: Translator) =>
  h.span
    .class(
      "schedule-now-pill rounded-full bg-primary px-1.5 text-[0.625rem] font-bold tabular-nums leading-[1.1rem] text-white",
      extraClass
    )
    .children(
      h.span.class("sr-only").children(t.t("Now")),
      " ",
      h.span.attr("data-now-time", "")
    );

const sessionsOf = (context: ScheduleContext, ids: readonly number[]) =>
  ids.flatMap((id) => {
    const session = context.sessions.get(id);

    return session === undefined ? [] : [session];
  });

export const CardSchedule = <M>(
  h: Html.H<M>,
  options: Readonly<{
    context: ScheduleContext;
    days: readonly CardDay[];
    slotCount: number;
  }>
) => {
  const { context } = options;
  const { t } = context;
  const dayCount = options.days.length;

  const nextSlot = options.days
    .flatMap((day) => day.slots)
    .find((slot) =>
      sessionsOf(context, slot.sessionIds).some(
        (session) => !isEnded(session, context.now)
      )
    );

  return h.div
    .attr("data-card-schedule", "")
    .attr("data-event-time-zone", "Europe/Warsaw")
    .attr("data-day-starts-at", "6")
    .children(
      ...options.days.map((day) => {
        const isFolded = context.folded.has(day.day.date);

        const anyVisible = day.slots.some((slot) =>
          slot.sessionIds.some((id) => context.visible.has(id))
        );

        return h.section
          .key(day.day.date)
          .attr("data-schedule-day", "")
          .attr("data-day", day.day.date)
          .attr("data-folded", isFolded ? "" : undefined)
          .attr("hidden", anyVisible ? undefined : "")
          .children(
            dayCount > 1 && DayHeader(h, { day: day.day, dayCount, isFolded }),
            h.div
              .id(day.day.panelId)
              .attr("data-day-panel", "")
              .children(
                ...day.slots.map((slot, index) => {
                  const sessions = sessionsOf(context, slot.sessionIds);

                  const isSlotEnded = sessions.every((session) =>
                    isEnded(session, context.now)
                  );

                  const hasVisible = sessions.some((session) =>
                    context.visible.has(session.id)
                  );

                  const labelId = `${day.day.panelId}-slot-${index + 1}`;

                  return h.div
                    .key(labelId)
                    .class(
                      "mb-8 time-slot-section print:mb-4 print:break-inside-avoid"
                    )
                    .attr("role", "group")
                    .attr("aria-labelledby", labelId)
                    .attr("data-ended", isSlotEnded ? "" : undefined)
                    .attr("hidden", hasVisible ? undefined : "")
                    .children(
                      h.div
                        .class("flex min-h-8 items-center gap-4 mb-3 px-2")
                        .children(
                          h.div
                            .id(labelId)
                            .class(
                              "text-sm font-semibold tabular-nums",
                              isSlotEnded
                                ? "text-foreground-muted"
                                : "text-foreground"
                            )
                            .children(
                              slot.dateLabel === ""
                                ? slot.hour
                                : `${slot.dateLabel} ${slot.hour}`
                            ),
                          context.isLive &&
                            slot === nextSlot &&
                            h.span
                              .class(
                                "text-sm text-teal-600 dark:text-teal-400 font-medium flex items-center gap-1.5 print:hidden"
                              )
                              .children(
                                h.span.class(
                                  "w-2 h-2 bg-teal-500 rounded-full live-dot"
                                ),
                                t.t("Now")
                              ),
                          h.span
                            .class("ml-auto text-xs text-foreground-muted")
                            .children(
                              t.n(
                                "%(counter)s session",
                                "%(counter)s sessions",
                                sessions.length,
                                { counter: sessions.length }
                              )
                            ),
                          !isSlotEnded &&
                            context.isProposalActive &&
                            options.slotCount > 1 &&
                            h.a
                              .attr("href", context.proposeUrl)
                              .class(
                                "print:hidden text-teal-600 bg-teal-400/20 dark:bg-teal-800/20 dark:text-teal-400 gap-1.5 p-1.5 rounded-lg hover:bg-teal-400/30 dark:hover:bg-teal-800/30 transition-colors hover:duration-0 shrink-0"
                              )
                              .children(
                                Icon(h, plusMini, "w-4 h-4"),
                                h.span.class("sr-only").children(t.t("Propose"))
                              )
                        ),
                      h.div
                        .class(
                          "session-grid grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-4 print:grid-cols-2 print:gap-3"
                        )
                        .children(
                          ...sessions.map((session) =>
                            SessionCard(h, {
                              eventSlug: context.slug,
                              isHidden: !context.visible.has(session.id),
                              now: context.now,
                              session,
                              t,
                            })
                          )
                        )
                    );
                })
              )
          );
      })
    );
};

export const BookmarkToggle = <M>(
  h: Html.H<M>,
  options: Readonly<{ session: SessionView; t: Translator; wrapper: string }>
) => {
  const { session } = options;
  const bookmarked = session.userBookmarked;

  return h.span
    .class("bookmark-affordance print:hidden", options.wrapper)
    .children(
      h.button
        .attr("type", "button")
        .attr("data-bookmark-toggle", "")
        .attr("data-session-id", String(session.id))
        .attr("aria-pressed", bookmarked ? "true" : "false")
        .class(
          "before:inset-0 before:-inset-y-2.5 before:absolute before:bg-transparent icon-btn icon-btn-clear relative z-20 shrink-0 self-center border border-transparent hover:border-border hover:bg-bg-tertiary gap-0.75 pointer-events-auto",
          bookmarked && "text-coral-600 dark:text-coral-400"
        )
        .children(
          Icon(h, bookmarked ? bookmarkSolid : bookmarkOutline, "size-4"),
          h.span.class("sr-only").children(options.t.t("Bookmark session")),
          h.span
            .attr("data-bookmark-count", "")
            .class(
              "text-xs tabular-nums",
              session.bookmarkCount === 0 && "hidden"
            )
            .children(String(session.bookmarkCount))
        )
    );
};

const BookmarkBadge = <M>(
  h: Html.H<M>,
  options: Readonly<{
    session: SessionView;
    signedIn: boolean;
    t: Translator;
    wrapper: string;
  }>
) => {
  const { session, t } = options;

  if (options.signedIn) {
    return BookmarkToggle(h, options);
  }

  return (
    session.bookmarkCount > 0 &&
    h.span
      .class("bookmark-affordance print:hidden", options.wrapper)
      .children(
        h.span
          .class(
            "relative z-20 inline-flex shrink-0 items-center self-center gap-0.75 p-1.5 text-xs text-foreground-secondary"
          )
          .children(
            h.span
              .class("tabular-nums")
              .attr("aria-hidden", "true")
              .children(String(session.bookmarkCount)),
            h.span
              .class("sr-only")
              .children(
                t.n(
                  "Bookmarked by %(counter)s person",
                  "Bookmarked by %(counter)s people",
                  session.bookmarkCount,
                  { counter: session.bookmarkCount }
                )
              )
          )
      )
  );
};

const CompactAvailability = <M>(
  h: Html.H<M>,
  options: Readonly<{ now: number; session: SessionView; t: Translator }>
) => {
  const { now, session, t } = options;
  const availability = availabilityAt(session, now);

  const muted = (text: string) =>
    h.span.class("font-medium text-foreground-muted").children(text);

  if (availability === "ended") {
    return muted(t.t("Ended"));
  }

  if (availability === "in-progress") {
    return muted(t.t("In Progress"));
  }

  if (availability === "unavailable") {
    return h.span
      .class("font-semibold tabular-nums text-foreground-muted")
      .children(session.seatsLabel);
  }

  if (availability === "full") {
    const full = h.span
      .class("font-semibold text-foreground-muted")
      .children(t.t("Full"));

    return session.waitingCount > 0
      ? h.span.children(
          full,
          " ",
          h.span
            .class("text-foreground-muted")
            .children(`· ${session.waitingCount} ${t.t("waiting")}`)
        )
      : full;
  }

  if (availability === "available") {
    return h.span
      .attr("data-spots-left", "")
      .class(
        "font-semibold tabular-nums",
        session.spotsScarce
          ? "text-coral-600 dark:text-coral-400"
          : "text-teal-700 dark:text-teal-400"
      )
      .children(
        t.n(
          "%(counter)s spot left",
          "%(counter)s spots left",
          session.spotsLeft,
          {
            counter: session.spotsLeft,
          }
        )
      );
  }

  return null;
};

const LedgerRow = <M>(
  h: Html.H<M>,
  options: Readonly<{
    context: ScheduleContext;
    session: SessionView;
    tile: LedgerTile;
  }>
) => {
  const { context, session, tile } = options;
  const { t } = context;

  const availability = CompactAvailability(h, {
    now: context.now,
    session,
    t,
  });

  return h.article
    .key(`row-${tile.sessionId}-${tile.startsAt}`)
    .class("min-w-0")
    .attr("data-session-wrapper", "")
    .attr("hidden", context.visible.has(session.id) ? undefined : "")
    .children(
      h.div
        .class(
          "session group/row relative flex flex-wrap items-center gap-x-2 rounded-lg px-2 py-2 max-sm:pl-12 sm:flex-nowrap sm:gap-x-3 transition-colors has-[a:hover]:duration-0 has-[a:hover]:bg-bg-tertiary dark:has-[a:hover]:bg-bg-tertiary/50 max-sm:has-[.bookmark-affordance]:pr-11 data-ended:opacity-65 data-ended:has-[a:hover]:opacity-100",
          session.userEnrolled && "bg-coral-50/60 dark:bg-coral-950/40"
        )
        .attr("data-no-morph", "")
        .attrs(sessionAttributes({ now: context.now, session, tile }))
        .children(
          h.a
            .attr("href", `?session=${session.id}`)
            .class("session-link absolute inset-0 z-10 rounded-lg")
            .attr("aria-haspopup", "dialog")
            .attr("aria-controls", `session-${session.id}`)
            .children(
              h.span.class("sr-only").children(openDetailsLabel(session, t))
            ),
          h.span
            .class(
              "w-8 shrink-0 whitespace-nowrap text-[0.7rem] tabular-nums text-foreground-secondary max-sm:absolute max-sm:left-2 max-sm:top-1/2 max-sm:-translate-y-1/2 sm:w-28 sm:pt-1.5"
            )
            .children(
              tile.startClock,
              h.span.class("hidden sm:inline").children("–"),
              h.span.class("block sm:inline").children(tile.endClock)
            ),
          h.span
            .class("flex min-w-0 flex-1 items-baseline gap-x-1.5")
            .children(
              h.span
                .class("truncate text-sm font-semibold text-foreground")
                .children(session.title),
              h.span
                .class("truncate text-xs text-foreground-muted")
                .children(session.host)
            ),
          h.span
            .class(
              "shrink-0 text-xs text-foreground-muted max-sm:basis-full sm:whitespace-nowrap sm:text-right"
            )
            .attr("title", session.locationLabel)
            .children(
              session.spaceName,
              session.durationLabel === "" ? "" : ` · ${session.durationLabel}`,
              session.minAge > 0 && " · ",
              session.minAge > 0 &&
                h.span
                  .class("font-medium text-coral-600 dark:text-coral-400")
                  .children(`${session.minAge}+`),
              availability !== null && " ",
              availability !== null &&
                h.span.class("print:hidden").children("· ", availability)
            ),
          BookmarkBadge(h, {
            session,
            signedIn: context.signedIn,
            t,
            wrapper:
              "z-20 shrink-0 self-center pointer-events-auto max-sm:absolute max-sm:right-1 max-sm:top-1/2 max-sm:-translate-y-1/2",
          }),
          h.span
            .class("sr-only")
            .attr("data-session-description", "")
            .children(session.description)
        )
    );
};

const ScheduleRail = <M>(
  h: Html.H<M>,
  options: Readonly<{
    days: readonly LedgerDay[];
    reachable: Option.Option<ReadonlySet<string>>;
    t: Translator;
  }>
) =>
  h.nav
    .class(
      "schedule-rail print:hidden sticky top-14.5 max-h-[calc(100dvh-6rem)] shrink-0 touch-none select-none self-start overflow-hidden py-1 text-foreground-muted"
    )
    .attr("aria-label", options.t.t("Jump to time"))
    .children(
      ...options.days.flatMap((day) => [
        h.span
          .key(`rail-${day.day.date}`)
          .class(
            "block px-1.5 pt-2 pb-0.5 text-center text-[0.625rem] font-bold uppercase text-foreground-secondary first:pt-0"
          )
          .children(day.day.shortName),
        ...day.hours.map((hour) =>
          h.a
            .key(`rail-${hour.slotKey}`)
            .attr(
              "hidden",
              Option.exists(
                options.reachable,
                (reachable) => !reachable.has(hour.slotKey)
              )
                ? ""
                : undefined
            )
            .attr("data-schedule-rail-hour", "")
            .class(
              "block rounded px-1.5 py-px text-center text-xs tabular-nums leading-snug [-webkit-touch-callout:none] hover:text-foreground data-active:bg-white data-active:font-bold data-active:text-coral-600 data-active:ring-1 data-active:ring-inset data-active:ring-coral-300/60 dark:data-active:bg-black dark:data-active:text-coral-400 dark:data-active:ring-coral-700/60"
            )
            .attr("href", `#slot-${hour.slotKey}`)
            .attr("draggable", "false")
            .attr("data-rail-hour", hour.slotKey)
            .attr(
              "aria-label",
              `${options.t.t("Jump to %(day)s %(time)s", {
                day: day.day.name,
                time: hour.clock,
              })}${hour.repeatedZone === "" ? "" : ` ${hour.repeatedZone}`}`
            )
            .children(hour.hourLabel)
        ),
      ])
    );

const Ledger = <M>(
  h: Html.H<M>,
  options: Readonly<{ context: ScheduleContext; days: readonly LedgerDay[] }>
) => {
  const { context } = options;

  return options.days.map((day) => {
    const isFolded = context.folded.has(day.day.date);

    const anyVisible = day.hours.some((hour) =>
      hour.tiles.some((tile) => context.visible.has(tile.sessionId))
    );

    return h.section
      .key(day.day.date)
      .attr("data-schedule-day", "")
      .attr("data-day", day.day.date)
      .attr("data-folded", isFolded ? "" : undefined)
      .class(
        "mb-6 border-y border-border bg-bg-secondary px-2 pt-3 pb-2 last:mb-0 sm:rounded-2xl sm:border sm:px-3"
      )
      .attr("hidden", anyVisible ? undefined : "")
      .children(
        DayHeader(h, {
          day: day.day,
          dayCount: options.days.length,
          isFolded,
        }),
        h.div
          .id(day.day.panelId)
          .attr("data-day-panel", "")
          .children(
            ...day.hours.map((hour) =>
              h.div
                .key(hour.slotKey)
                .class("time-slot-section scroll-mt-24")
                .id(`slot-${hour.slotKey}`)
                .attr("data-slot-hour", hour.slotKey)
                .attr(
                  "hidden",
                  hour.tiles.some((tile) => context.visible.has(tile.sessionId))
                    ? undefined
                    : ""
                )
                .children(
                  h.div
                    .class(
                      "px-2 pt-3 pb-1 text-[0.7rem] font-bold tabular-nums tracking-wide text-foreground-muted"
                    )
                    .children(
                      hour.clock,
                      hour.repeatedZone !== "" &&
                        h.span
                          .class("ml-1 text-[0.6rem]")
                          .children(hour.repeatedZone)
                    ),
                  h.div
                    .class("session-grid divide-y-visible relative")
                    .children(
                      ...hour.tiles.flatMap((tile) => {
                        const session = context.sessions.get(tile.sessionId);

                        return session === undefined
                          ? []
                          : [LedgerRow(h, { context, session, tile })];
                      })
                    )
                )
            )
          )
      );
  });
};

const RoomTileView = <M>(
  h: Html.H<M>,
  options: Readonly<{
    context: ScheduleContext;
    rowIndex: number;
    session: SessionView;
    tile: RoomTile;
  }>
) => {
  const { context, session, tile } = options;
  const { t } = context;

  const availability = CompactAvailability(h, {
    now: context.now,
    session,
    t,
  });

  return h.div
    .key(`tile-${tile.sessionId}`)
    .class("justify-self-start p-0.5")
    .attrs({
      "data-room-lanes-cell": "",
      "data-tile-col": String(tile.column),
      "data-tile-lane": String(tile.laneIndex),
      "data-tile-lanes": String(tile.laneCount),
      "data-tile-row": String(options.rowIndex),
      "data-tile-span": String(tile.span),
    })
    .children(
      h.article
        .class("h-full min-w-0")
        .attr("data-session-wrapper", "")
        .attr("data-slot-hour", tile.slotKey)
        .attr("hidden", context.visible.has(session.id) ? undefined : "")
        .children(
          h.div
            .class(
              "session group/tile relative flex h-full flex-col gap-1 rounded-xl border border-border pb-1 bg-bg-secondary p-2 transition-colors hover:border-neutral-300 dark:hover:border-neutral-600 data-ended:opacity-65 data-ended:hover:opacity-100",
              session.userEnrolled && "bg-coral-50/60 dark:bg-coral-950/40"
            )
            .attrs(
              sessionAttributes({
                now: context.now,
                session,
                tile: { endIso: tile.endIso, startIso: tile.startIso },
              })
            )
            .children(
              h.a
                .attr("href", `?session=${session.id}`)
                .class("session-link absolute inset-0 z-10 rounded-xl")
                .attr("aria-haspopup", "dialog")
                .attr("aria-controls", `session-${session.id}`)
                .attr("aria-describedby", `room-lane-room-${tile.column}`)
                .children(
                  h.span.class("sr-only").children(openDetailsLabel(session, t))
                ),
              h.h4
                .class(
                  "w-fit text-sm font-semibold leading-snug text-foreground wrap-anywhere text-pretty"
                )
                .attr("data-morph", "title")
                .children(session.title),
              session.host !== "" &&
                h.div
                  .class(
                    "flex min-w-0 items-center gap-0.75 text-xs text-foreground-muted"
                  )
                  .children(
                    h.span
                      .class("shrink-0")
                      .attr("data-morph", "avatar")
                      .children(
                        PersonAvatar(h, {
                          person: session.presenter,
                          size: "size-5",
                        })
                      ),
                    h.span
                      .class("truncate")
                      .attr("data-morph", "host")
                      .children(session.host)
                  ),
              h.span
                .class("truncate text-xs tabular-nums text-foreground-muted")
                .attr("data-morph", "time")
                .children(
                  `${tile.startClock}–${tile.endClock}`,
                  session.minAge > 0 && " · ",
                  session.minAge > 0 &&
                    h.span
                      .class("font-medium text-coral-600 dark:text-coral-400")
                      .children(`${session.minAge}+`)
                ),
              h.div
                .class(
                  "mt-auto flex items-center justify-between gap-2 pt-0.5 text-xs"
                )
                .attr("data-morph", "meta")
                .children(
                  h.span
                    .class("min-w-0 truncate text-foreground-muted")
                    .children(availability),
                  BookmarkBadge(h, {
                    session,
                    signedIn: context.signedIn,
                    t,
                    wrapper: "shrink-0",
                  })
                )
            )
        )
    );
};

const distinct = (values: readonly number[]) =>
  [...new Set(values)].toSorted((left, right) => left - right);

const rowTrack = (row: RoomRow) => {
  if (Predicate.isTagged(row, "DayHeading")) {
    return "var(--row-track-0, var(--row-track))";
  }

  return row.isFold
    ? "var(--row-track-fold, var(--row-track))"
    : `var(--row-track-${row.minutes}, var(--row-track))`;
};

export const ROOM_LANES_STYLE = "room-lanes-style";

export const roomGridStyle = (grid: RoomGrid) => {
  const timeRows = grid.rows.flatMap((row) =>
    Predicate.isTagged(row, "Time") ? [row] : []
  );

  const tiles = timeRows.flatMap((row) => row.tiles);

  const minutes = distinct(
    timeRows.filter((row) => !row.isFold).map((row) => row.minutes)
  );

  return [
    `.room-lanes { --rooms: ${grid.columns.length}; --rows: ${grid.rows.length}; ${minutes
      .map(
        (length) =>
          `--row-track-${length}: minmax(calc(var(--row-track-unit) * ${length} / 60), auto);`
      )
      .join(" ")} }`,
    `.room-lanes-body { grid-template-rows: ${grid.rows.map(rowTrack).join(" ")}; }`,
    ...grid.columns.map(
      (_column, index) =>
        `[data-lane-col="${index + 1}"], [data-tile-col="${index + 1}"] { grid-column: ${index + 2}; }`
    ),
    ...grid.rows.flatMap((_row, index) => [
      `[data-lane-row="${index + 1}"] { grid-row: ${index + 1}; }`,
      `[data-tile-row="${index + 1}"] { grid-row-start: ${index + 1}; }`,
    ]),
    ...distinct(tiles.map((tile) => tile.span)).map(
      (span) => `[data-tile-span="${span}"] { grid-row-end: span ${span}; }`
    ),
    ...distinct(tiles.map((tile) => tile.laneCount)).map(
      (count) =>
        `[data-tile-lanes="${count}"] { width: calc(100% / ${count}); }`
    ),
    ...distinct(tiles.map((tile) => tile.laneIndex)).map(
      (lane) =>
        `[data-tile-lane="${lane}"] { transform: translateX(calc(${lane} * 100%)); }`
    ),
  ].join("\n");
};

const RoomBodyCells = <M>(
  h: Html.H<M>,
  options: Readonly<{ context: ScheduleContext; grid: RoomGrid }>
) => {
  const { context, grid } = options;

  return grid.rows.flatMap((row, index) => {
    const rowNumber = index + 1;

    if (Predicate.isTagged(row, "DayHeading")) {
      const isFolded = context.folded.has(row.day.date);

      return [
        h.div
          .key(`day-${row.dayIndex}`)
          .class("room-lanes-day")
          .attrs({
            "data-day": row.day.date,
            "data-day-heading": "",
            "data-folded": isFolded ? "" : undefined,
            "data-lane-day": String(row.dayIndex),
            "data-lane-day-heading": String(row.dayIndex),
            "data-lane-row": String(rowNumber),
          })
          .children(
            h.h3
              .class(
                "sticky left-0 py-1 text-sm font-bold uppercase tracking-wide text-foreground-secondary"
              )
              .children(
                DayFoldToggle(h, {
                  day: row.day,
                  extraClass: "inline-flex",
                  isFolded,
                })
              )
          ),
      ];
    }

    return [
      h.div
        .key(`time-${rowNumber}`)
        .class(
          "room-lanes-time sticky left-0 z-40 bg-background pr-1 text-right text-[0.7rem] font-bold tabular-nums text-foreground-muted"
        )
        .attr("data-lane-row", String(rowNumber))
        .attr("data-lane-day", String(row.dayIndex))
        .children(
          !row.isCut && row.clock,
          !row.isCut &&
            row.repeatedZone !== "" &&
            h.span.class("block text-[0.55rem]").children(row.repeatedZone)
        ),
      h.div
        .key(`line-${rowNumber}`)
        .class(
          "room-lanes-line",
          index > 0 && "border-t border-border/60",
          row.isCut && "room-lanes-line-cut"
        )
        .attrs({
          "data-lane-day": String(row.dayIndex),
          "data-lane-row": String(rowNumber),
          "data-row-end": row.endIso,
          "data-row-start": row.startIso,
          "data-row-track": row.isFold ? "fold" : String(row.minutes),
        })
        .children(
          row.isFold &&
            h.span
              .class(
                "room-lanes-fold-label px-2 text-[0.6rem] font-semibold uppercase tracking-widest text-foreground-muted"
              )
              .children(
                context.t.t("Nothing new until %(until)s", {
                  until: row.foldUntil,
                })
              ),
          !row.isFold &&
            row.opensSlot &&
            h.span
              .class("time-slot-section block h-full scroll-mt-40")
              .id(`slot-${row.slotKey}`)
              .attr("data-slot-hour", row.slotKey)
              .attr("aria-hidden", "true")
        ),
      ...row.tiles.flatMap((tile) => {
        const session = context.sessions.get(tile.sessionId);

        return session === undefined
          ? []
          : [
              RoomTileView(h, {
                context,
                rowIndex: rowNumber,
                session,
                tile,
              }),
            ];
      }),
    ];
  });
};

const RoomsGrid = <M>(
  h: Html.H<M>,
  options: Readonly<{ context: ScheduleContext; grid: RoomGrid }>
) => {
  const { context, grid } = options;
  const { t } = context;
  const [firstDay] = grid.days;

  return h.div.class("contents").children(
    RawHtml(h, { className: "contents", slot: ROOM_LANES_STYLE }),
    h.div
      .key("room-lanes")
      .class("room-lanes bg-background")
      .attr("data-rooms", String(grid.columns.length))
      .attr("data-rows", String(grid.rows.length))
      .children(
        h.div
          .class("sticky top-14 z-30 border-b border-border/60 bg-background")
          .children(
            firstDay !== undefined &&
              h.div
                .class(
                  "room-lanes-day-current border-b border-border/60 bg-background"
                )
                .children(
                  DayFoldToggle(h, {
                    bar: 0,
                    day: firstDay,
                    extraClass: "inline-flex",
                    isFolded: context.folded.has(firstDay.date),
                  })
                ),
            h.div
              .class("room-lanes-head scrollview-fade-x-8")
              .attr("data-room-lanes-head", "")
              .children(
                h.div
                  .class(
                    "room-lanes-corner z-10 bg-background text-[0.625rem] font-semibold uppercase tracking-widest text-foreground-muted px-1 py-1.5 text-right flex items-end justify-end text-box-trim-both"
                  )
                  .children(t.t("Time")),
                h.div.class("room-lanes-grid").children(
                  ...grid.columns.map((column, index) =>
                    h.div
                      .key(`head-${column.key}`)
                      .class("room-lanes-head-cell px-2 py-1.5")
                      .attr("data-lane-col", String(index + 1))
                      .attr("data-lane-group", column.groupKey)
                      .children(
                        h.div
                          .class(
                            "min-h-[1lh] wrap-anywhere text-pretty text-[0.625rem] font-semibold uppercase tracking-widest text-foreground-muted",
                            !column.startsGroup && "invisible"
                          )
                          .attr("data-lane-group-label", "")
                          .children(column.group),
                        h.div
                          .class(
                            "wrap-anywhere text-pretty text-xs font-bold uppercase tracking-wide text-foreground-secondary"
                          )
                          .attr("aria-hidden", "true")
                          .children(column.name),
                        h.span
                          .class("sr-only")
                          .id(`room-lane-room-${index + 1}`)
                          .children(
                            column.group === ""
                              ? column.name
                              : `${column.group}, ${column.name}`
                          )
                      )
                  ),
                  ...grid.columns.map((column, index) =>
                    h.div
                      .key(`head-rule-${column.key}`)
                      .class("room-lanes-rule room-lanes-head-rule")
                      .attr("data-lane-col", String(index + 1))
                  )
                )
              )
          ),
        h.div.class("room-lanes-scroll-shell").children(
          h.div
            .class(
              "room-lanes-scroll scrollview-fade-x-16 overflow-x-auto overflow-y-clip overscroll-x-contain"
            )
            .attr("data-room-lanes-scroll", "")
            .attr("tabindex", "0")
            .attr("role", "region")
            .attr("aria-label", t.t("Rooms schedule"))
            .children(
              h.div.class("room-lanes-grid room-lanes-body").children(
                firstDay !== undefined &&
                  h.h3
                    .class("sr-only")
                    .attrs({
                      "data-day": firstDay.date,
                      "data-day-heading": "",
                      "data-folded": context.folded.has(firstDay.date)
                        ? ""
                        : undefined,
                      "data-lane-day-heading": "0",
                    })
                    .children(
                      h.span.attr("data-day-name", "").children(firstDay.name),
                      " ",
                      h.span
                        .attr("data-day-date", "")
                        .children(firstDay.dateLabel)
                    ),
                ...RoomBodyCells(h, { context, grid }),
                ...grid.columns.map((column, index) =>
                  h.div
                    .key(`rule-${column.key}`)
                    .class("room-lanes-rule")
                    .attr("data-lane-col", String(index + 1))
                )
              )
            ),
          h.div
            .class("room-lanes-overlays")
            .attr("data-room-lanes-overlays", "")
            .children(
              h.div
                .class("room-lanes-now")
                .attr("data-room-lanes-now", "")
                .attr("aria-hidden", "true")
                .attr("hidden", "")
                .children(
                  h.div
                    .class("schedule-now-line")
                    .children(
                      NowMarker(
                        h,
                        "absolute top-0 start-[3px] -translate-y-1/2",
                        t
                      )
                    )
                )
            )
        ),
        h.div
          .class(
            "sticky bottom-0 z-30 overflow-x-auto overscroll-x-contain bg-background"
          )
          .attr("data-room-lanes-foot", "")
          .attr("aria-hidden", "true")
          .attr("tabindex", "-1")
          .children(h.div.class("room-lanes-grid h-px"))
      )
  );
};

export const CompactSchedule = <M>(
  h: Html.H<M>,
  options: Readonly<{
    context: ScheduleContext;
    days: readonly LedgerDay[];
    grid: RoomGrid;
    view: ScheduleView;
  }>
) => {
  const { context, grid } = options;
  const isRooms = options.view === "rooms";

  return h.div
    .class(isRooms ? "breakout" : "-mx-4 sm:mx-0")
    .attrs({
      "data-compact-schedule": "",
      "data-day-starts-at": "6",
      "data-event-time-zone": "Europe/Warsaw",
      "data-now": String(Math.floor(context.now / MINUTE_MS) * MINUTE_MS),
      "data-now-label": context.t.t("Now"),
      "data-view": options.view,
    })
    .children(
      h.div.class("flex items-start sm:gap-1").children(
        h.div
          .class("min-w-0 flex-1")
          .children(
            ...(isRooms
              ? [RoomsGrid(h, { context, grid })]
              : Ledger(h, { context, days: options.days }))
          ),
        ScheduleRail(h, {
          days: options.days,
          reachable: isRooms
            ? Option.some(
                new Set(
                  grid.rows.flatMap((row) =>
                    Predicate.isTagged(row, "Time") && row.opensSlot
                      ? [row.slotKey]
                      : []
                  )
                )
              )
            : Option.none(),
          t: context.t,
        })
      )
    );
};
