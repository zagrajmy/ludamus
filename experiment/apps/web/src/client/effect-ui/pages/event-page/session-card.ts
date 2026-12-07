import { Option } from "effect";
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

import type { AvatarPerson } from "../../../../ui/avatar-person.js";
import { cx } from "../../../../ui/cx.js";
import type { Translator } from "../../../../ui/i18n.js";
import { clockMini, mapPinMini } from "../../../../ui/icons.js";
import {
  availabilityAt,
  isEnded,
  statusAt,
} from "../../../event-page/filters.js";
import type { FieldPill, SessionView } from "../../../event-page/flags.js";
import { Icon } from "../../kit/icon.js";

const codePoints = (text: string): readonly string[] =>
  text.match(/./gsu) ?? [];

const palette = (name: string) => {
  const { length } = codePoints(name);

  if (length % 4 === 0) {
    return { background: "bg-coral-400", text: "text-neutral-900" };
  }

  if (length % 3 === 0) {
    return { background: "bg-teal-400", text: "text-neutral-900" };
  }

  if (length % 2 === 0) {
    return { background: "bg-teal-500", text: "text-neutral-900" };
  }

  return {
    background: "bg-warm-400 dark:bg-warm-800",
    text: "text-neutral-900 dark:text-neutral-50",
  };
};

export const PersonAvatar = <M>(
  h: Html.H<M>,
  options: Readonly<{ person: AvatarPerson; size: string }>
) => {
  const { avatarUrl, name } = options.person;

  if (name === "" && Option.isNone(avatarUrl)) {
    return null;
  }

  const colors = palette(name);

  return h.div
    .class(cx(options.size, "shrink-0 relative"))
    .attr("role", "img")
    .attr("data-ph-block", "")
    .attr("aria-label", name)
    .children(
      h.div
        .class(
          "absolute inset-0 border border-white/80 dark:border-neutral-900 rounded-full overflow-hidden"
        )
        .children(
          h.div
            .class(
              cx(
                "absolute inset-0",
                colors.background,
                "flex items-center justify-center"
              )
            )
            .attr("aria-hidden", "true")
            .children(
              h.span
                .class(cx("text-xs font-semibold", colors.text))
                .attr("data-ph-mask", "")
                .children(codePoints(name).slice(0, 2).join("").toUpperCase())
            ),
          Option.isSome(avatarUrl) &&
            h.img
              .attrs({
                alt: "",
                "data-avatar-image": "",
                height: "32",
                loading: "lazy",
                src: avatarUrl.value,
                width: "32",
              })
              .class("absolute inset-0 h-full w-full object-cover")
        )
    );
};

export type TileTiming = Readonly<{
  dayLabel?: string;
  endIso: string;
  startIso: string;
}>;

const flag = (on: boolean) => (on ? "true" : "false");

export const sessionAttributes = (
  options: Readonly<{ now: number; session: SessionView; tile?: TileTiming }>
): Readonly<Record<string, string | undefined>> => {
  const { now, session, tile } = options;

  const base = {
    "data-availability": session.availability,
    "data-bookmarked": flag(session.userBookmarked),
    "data-host": session.host,
    "data-min-age": String(session.minAge),
    "data-session-id": String(session.id),
    "data-space": session.spaceId,
    "data-space-name": session.spaceName,
    "data-space-order": session.spaceOrder,
    "data-status": statusAt(session, now),
    "data-tag-categories": session.tagCategories,
    "data-tags": session.tags,
    "data-takes-enrollment": flag(session.takesEnrollment),
    "data-title": session.title.toLowerCase(),
    "data-user-enrolled": flag(session.userEnrolled),
    "data-user-waiting": flag(session.userWaiting),
    "data-venue": session.venueId,
    "data-venue-name": session.venueName,
  };

  return Option.match(session.timing, {
    onNone: () => base,
    onSome: (timing) => ({
      ...base,
      "data-day": tile?.startIso.slice(0, 10) ?? timing.day,
      "data-day-label": tile?.dayLabel ?? timing.dayLabel,
      "data-end": tile?.endIso ?? timing.endIso,
      "data-ended": isEnded(session, now) ? "" : undefined,
      "data-hour": tile?.startIso.slice(11, 16) ?? timing.hour,
      "data-session-end": timing.sessionEndIso,
      "data-start": tile?.startIso ?? timing.startIso,
    }),
  });
};

export const openDetailsLabel = (session: SessionView, t: Translator) =>
  t.t("Open details for %(title)s", { title: session.title });

export const FieldPillView = <M>(h: Html.H<M>, pill: FieldPill) =>
  h.span
    .class(
      "inline-flex min-w-0 items-center gap-1 rounded-2xl font-medium max-w-full bg-warm-200/80 dark:bg-neutral-700 text-warm-700 dark:text-neutral-300 text-sm px-2.5 py-0.5"
    )
    .attr("title", pill.value)
    .children(
      Option.isSome(pill.icon) &&
        Icon(h, pill.icon.value, "size-3.5 shrink-0 opacity-80"),
      h.span.class("truncate").children(pill.value)
    );

const AgePill = <M>(h: Html.H<M>, age: number, t: Translator) =>
  h.span
    .class(
      "px-2.5 py-0.5 rounded-2xl text-sm font-medium max-w-full truncate",
      age >= 18
        ? "bg-coral-100 dark:bg-coral-900/50 text-coral-700 dark:text-coral-300"
        : "bg-warm-200/80 dark:bg-neutral-700 text-warm-700 dark:text-neutral-300"
    )
    .attr("title", `${t.t("Minimum age")}: ${age} ${t.t("years")}`)
    .children(
      h.span.class("sr-only").children(`${t.t("Minimum age")}:`),
      h.span.children(`${age}+`)
    );

const TagsCloud = <M>(h: Html.H<M>, session: SessionView, t: Translator) =>
  (session.pills.length > 0 || session.minAge > 0) &&
  h.div
    .class("flex flex-wrap gap-1 mt-2 session-tags-cloud items-center")
    .children(
      ...session.pills.map((pill) => FieldPillView(h, pill)),
      session.minAge > 0 && AgePill(h, session.minAge, t),
      session.overflowPills.length > 0 &&
        h.div
          .class(
            "session-tags-more relative inline-flex items-center justify-center pointer-events-auto"
          )
          .children(
            h.div
              .class("session-tags-popover pointer-events-none")
              .attr("role", "tooltip")
              .children(
                h.div
                  .class(
                    "session-tags-bubble rounded-xl border border-border bg-bg-secondary p-2 shadow-(--shadow-elevated) flex flex-wrap gap-1"
                  )
                  .children(
                    ...session.overflowPills.map((pill) =>
                      FieldPillView(h, pill)
                    )
                  )
              ),
            h.span
              .class(
                "text-sm font-medium text-foreground-muted hover:text-foreground-secondary cursor-help border-b border-dotted border-foreground-muted hover:border-foreground-secondary"
              )
              .children(`+${session.overflowPills.length}`)
          )
    );

export const LocationCrumbs = <M>(
  h: Html.H<M>,
  options: Readonly<{ eventSlug: string; session: SessionView }>
) => {
  const { crumbs } = options.session;

  return (
    crumbs.length > 0 &&
    h.span
      .class("flex min-w-0 items-baseline")
      .attr("title", options.session.locationLabel)
      .children(
        ...crumbs.flatMap((crumb, index) => {
          const isLast = index === crumbs.length - 1;
          const width = isLast ? "min-w-0" : "min-w-[3ch] shrink-[100000]";

          return [
            index > 0 &&
              h.span
                .attr("aria-hidden", "true")
                .class("shrink-0 whitespace-pre")
                .children(" > "),
            crumb.spaceFilter === ""
              ? h.span.class("truncate", width).children(crumb.name)
              : h.a
                  .attr(
                    "href",
                    `/event/${options.eventSlug}/?space=${crumb.spaceFilter}#schedule-region`
                  )
                  .class(
                    "pointer-events-auto truncate underline decoration-dotted underline-offset-4 hover:text-primary",
                    width
                  )
                  .children(crumb.name),
          ];
        })
      )
  );
};

const SeatCount = <M>(h: Html.H<M>, session: SessionView) =>
  h.span
    .class("text-sm font-semibold tabular-nums text-foreground-muted")
    .children(session.seatsLabel);

const AvailabilityLabel = <M>(
  h: Html.H<M>,
  options: Readonly<{ now: number; session: SessionView; t: Translator }>
) => {
  const { now, session, t } = options;
  const availability = availabilityAt(session, now);

  if (availability === "proposal") {
    return session.requestedSeats > 0 && SeatCount(h, session);
  }

  if (availability === "full") {
    return (
      session.waitingCount > 0 &&
      h.span
        .class("text-sm font-medium text-foreground-muted")
        .children(`${session.waitingCount} ${t.t("waiting")}`)
    );
  }

  if (availability === "available") {
    return h.span
      .attr("data-spots-left", "")
      .class(
        "text-sm font-semibold",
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

  if (availability === "ended") {
    return h.span
      .class("text-xs font-medium text-foreground-muted")
      .children(t.t("Ended"));
  }

  if (availability === "in-progress") {
    return h.span
      .class("text-xs font-medium text-foreground-muted")
      .children(t.t("In Progress"));
  }

  return availability === "unavailable" && SeatCount(h, session);
};

const PresenterRow = <M>(h: Html.H<M>, session: SessionView, t: Translator) =>
  (session.host !== "" || session.enrolledCount > 0) &&
  h.div
    .class("flex items-center gap-2.5 my-3.5 first:mt-0 min-w-0 flex-nowrap")
    .children(
      session.host !== "" &&
        h.span
          .class("shrink-0 relative")
          .attr("data-morph", "avatar")
          .children(
            PersonAvatar(h, { person: session.presenter, size: "size-8" })
          ),
      session.host !== "" &&
        h.span
          .class(
            "shrink-0 max-w-[12rem] truncate text-base font-medium text-foreground-secondary"
          )
          .attr("data-morph", "host")
          .attr("title", session.host)
          .children(session.host),
      session.enrolledCount > 0 &&
        h.span
          .class("shrink-0 flex justify-end grow -space-x-2")
          .attr("data-enrolled-count", "")
          .attr("role", "img")
          .attr(
            "aria-label",
            t.n(
              "%(counter)s participant enrolled",
              "%(counter)s participants enrolled",
              session.enrolledCount,
              { counter: session.enrolledCount }
            )
          )
          .children(
            ...session.participants
              .slice(0, 3)
              .map((person) => PersonAvatar(h, { person, size: "w-7 h-7" }))
          )
    );

const ProposalSlot = <M>(h: Html.H<M>, session: SessionView, t: Translator) =>
  session.slotLabel === ""
    ? h.span.class("shrink-0").children(t.t("Any time"))
    : h.span
        .class("flex min-w-0 items-center gap-1.5")
        .children(
          h.span.class("truncate tabular-nums").children(session.slotLabel),
          session.overflowSlots.length > 0 &&
            h.span
              .class("shrink-0 text-foreground-muted")
              .children(
                t.n(
                  "+%(counter)s more",
                  "+%(counter)s more",
                  session.overflowSlots.length,
                  { counter: session.overflowSlots.length }
                ),
                h.span
                  .class("sr-only")
                  .attr("data-overflow-slots", "")
                  .children(session.overflowSlots.join(", "))
              )
        );

export const CoverHeading = <M>(
  h: Html.H<M>,
  options: Readonly<{
    closeButton?: View.Input<M>;
    extraClass: string;
    headingId?: string;
    title: string;
    titleInset?: string;
    url: string;
  }>
) =>
  h.div
    .class(
      "relative mx-1 mt-1 flex shrink-0 flex-col justify-end overflow-hidden rounded-xl bg-neutral-800",
      options.extraClass
    )
    .attr("data-cover", "")
    .children(
      h.img
        .attrs({
          alt: "",
          "data-cover-image": "",
          "data-morph": "cover",
          height: "360",
          src: options.url,
          width: "640",
        })
        .class("absolute inset-0 size-full rounded-xl object-cover"),
      h.div
        .class(
          "relative scrim-title rounded-b-xl pt-16 pb-4",
          options.titleInset ?? "ps-4",
          options.closeButton === undefined ? "pe-4" : "pe-14"
        )
        .attr("data-morph", "scrim")
        .children(
          h.h3
            .attr("id", options.headingId)
            .class(
              "w-fit wrap-anywhere text-pretty text-3xl font-bold leading-tight tracking-tight text-white print:text-lg"
            )
            .attr("data-morph", "cover-title")
            .children(options.title)
        ),
      h.div
        .class("absolute top-1 right-1 size-11")
        .attr("data-morph", "close")
        .children(options.closeButton)
    );

export const SessionCard = <M>(
  h: Html.H<M>,
  options: Readonly<{
    eventSlug: string;
    isHidden: boolean;
    now: number;
    review?: Readonly<{ href: string; label: string }>;
    session: SessionView;
    t: Translator;
  }>
) => {
  const { now, review, session, t } = options;

  const label =
    review === undefined ? openDetailsLabel(session, t) : review.label;

  const isProposal = session.availability === "proposal";

  return h.article
    .key(`card-${session.id}`)
    .class("h-full min-w-0 print:break-inside-avoid")
    .attr("data-session-wrapper", "")
    .attr("data-session-card", String(session.id))
    .attr("hidden", options.isHidden ? "" : undefined)
    .children(
      h.div
        .class(
          "session relative flex h-full w-full flex-col rounded-2xl border duration-100 ring-offset-background ring-offset-[.5px] bg-(--card-surface) hover:ring-1 hover:ring-neutral-200 dark:hover:ring-neutral-600 hover:[--pb-scale:1.01]",
          isProposal
            ? "[--card-surface:var(--color-proposal-surface)] border-dashed border-warm-400 dark:border-warm-700"
            : "[--card-surface:var(--color-neutral-50)] dark:[--card-surface:var(--color-neutral-800)] border-border",
          session.userEnrolled && "ring-2 ring-coral-400"
        )
        .attrs(sessionAttributes({ now, session }))
        .children(
          h.a
            .attr(
              "href",
              review === undefined ? `?session=${session.id}` : review.href
            )
            .class("session-link absolute inset-0 z-10 rounded-2xl")
            .attr("aria-haspopup", review === undefined ? "dialog" : undefined)
            .attr(
              "aria-controls",
              review === undefined ? `session-${session.id}` : undefined
            )
            .attr("aria-label", label)
            .children(h.span.class("sr-only").children(label)),
          session.coverUrl !== "" &&
            CoverHeading(h, {
              extraClass: "min-h-40",
              title: session.title,
              titleInset: "ps-3",
              url: session.coverUrl,
            }),
          h.div
            .class(
              "relative z-10 flex min-h-0 flex-1 flex-col px-4 pb-4 pointer-events-none pt-4 print:px-3 print:pb-3 print:pt-2"
            )
            .children(
              h.header.children(
                session.coverUrl === "" &&
                  h.h3
                    .class(
                      "w-fit overflow-hidden wrap-anywhere text-pretty text-3xl font-bold leading-tight tracking-tight text-foreground-primary print:text-lg"
                    )
                    .attr("data-morph", "title")
                    .children(session.title),
                PresenterRow(h, session, t)
              ),
              session.description !== "" &&
                h.p
                  .class(
                    "pointer-events-auto select-text text-sm mb-2 line-clamp-3 text-foreground-primary"
                  )
                  .attr("data-session-description", "")
                  .children(session.description),
              h.div
                .class("relative")
                .attr("data-morph", "tags")
                .children(TagsCloud(h, session, t)),
              h.div.class("flex-1"),
              h.div
                .class(
                  "mt-auto pt-4 flex items-center justify-between gap-3 min-w-0"
                )
                .attr("data-morph", "meta")
                .children(
                  h.div
                    .class(
                      "flex items-center gap-1.5 text-sm text-foreground-secondary min-w-0 overflow-hidden"
                    )
                    .children(
                      session.crumbs.length > 0 &&
                        Icon(
                          h,
                          mapPinMini,
                          "size-4 shrink-0 text-foreground-muted/80"
                        ),
                      isProposal
                        ? ProposalSlot(h, session, t)
                        : LocationCrumbs(h, {
                            eventSlug: options.eventSlug,
                            session,
                          }),
                      session.durationLabel !== "" &&
                        Icon(
                          h,
                          clockMini,
                          "size-4 shrink-0 text-foreground-muted/80"
                        ),
                      session.durationLabel !== "" &&
                        h.span.class("shrink-0").children(session.durationLabel)
                    ),
                  h.div
                    .class("shrink-0 flex items-center gap-2 print:hidden")
                    .children(AvailabilityLabel(h, { now, session, t }))
                )
            ),
          h.div
            .class("h-0")
            .attr("aria-hidden", "true")
            .attr("data-morph", "footer")
        )
    );
};
