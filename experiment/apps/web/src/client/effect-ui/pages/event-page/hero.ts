import type { Html } from "effect/ui/html";

import { cx } from "../../../../ui/cx.js";
import type { Translator } from "../../../../ui/i18n.js";
import type { IconData } from "../../../../ui/icon.js";
import {
  checkCircleMini,
  clockMini,
  informationCircleMini,
  lightBulbMini,
  mapMini,
  mapPinMini,
  printerMini,
  queueListMini,
  userPlusMini,
} from "../../../../ui/icons.js";
import type {
  EventDates,
  EventHero,
  StatusPill,
} from "../../../event-page/flags.js";
import { Icon } from "../../kit/icon.js";
import { RawHtml } from "../../kit/raw-html.js";
import { IslandSlot } from "../../shell/islands.js";

const pillIcons: ReadonlyMap<string, IconData> = new Map([
  ["check-circle", checkCircleMini],
  ["clock", clockMini],
  ["light-bulb", lightBulbMini],
  ["user-plus", userPlusMini],
]);

const StatusPillView = <M>(h: Html.H<M>, pill: StatusPill) =>
  h.div
    .key(pill.label)
    .class(
      "inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-sm font-medium",
      pill.classes
    )
    .children(
      pill.icon === "live"
        ? h.span.class("w-2 h-2 bg-teal-500 rounded-full live-dot")
        : Icon(h, pillIcons.get(pill.icon) ?? clockMini, "w-4 h-4"),
      pill.label
    );

const HeroTools = <M>(
  h: Html.H<M>,
  options: Readonly<{ hero: EventHero; onCover: boolean; t: Translator }>
) => {
  const horizontal = options.onCover && options.hero.coverButtonsAtBottom;

  const tool = (href: string, label: string, glyph: IconData) =>
    h.a
      .attr("href", href)
      .class(
        cx(
          "icon-btn shrink-0 justify-center overflow-hidden",
          options.onCover
            ? "size-11 rounded-xl bg-bg-secondary"
            : "size-12 rounded-2xl"
        )
      )
      .attr("title", label)
      .children(
        Icon(h, glyph, "size-5"),
        h.span.class("sr-only").children(label)
      );

  return h.div
    .class(
      cx(
        "flex gap-1",
        horizontal ? "flex-row" : "flex-col max-sm:basis-full sm:flex-row"
      )
    )
    .children(
      tool(
        options.hero.printUrl,
        options.t.t("Print the program"),
        printerMini
      ),
      options.hero.mapsUrl !== "" &&
        tool(options.hero.mapsUrl, options.t.t("Venue maps"), mapMini)
    );
};

export const EventDatesView = <M>(
  h: Html.H<M>,
  options: Readonly<{ dates: EventDates; t: Translator }>
) => {
  const { dates } = options;

  if (dates.isSameDay) {
    return h.div
      .class("text-box-trim-both")
      .attr("data-event-dates", "")
      .children(
        h.div
          .class("font-medium leading-none text-foreground")
          .children(
            h.time.attr("datetime", dates.startIso).children(dates.startDay)
          ),
        h.div
          .class("text-foreground-muted leading-none mt-0.5 tabular-nums")
          .children(
            h.time.attr("datetime", dates.startIso).children(dates.startTime),
            "–",
            h.time.attr("datetime", dates.endIso).children(dates.endTime)
          )
      );
  }

  const endpoint = (iso: string, short: string, time: string) =>
    h.time
      .class("whitespace-nowrap")
      .attr("datetime", iso)
      .children(
        `${short}, `,
        h.span.class("text-foreground-muted tabular-nums").children(time)
      );

  return h.div
    .class("text-box-trim-both")
    .attr("data-event-dates", "")
    .children(
      h.div
        .class("font-medium leading-tight text-foreground")
        .children(
          endpoint(dates.startIso, dates.startShort, dates.startTime),
          " ",
          h.span.attr("aria-hidden", "true").children("–"),
          h.span.class("sr-only").children(options.t.tc("date range", "to")),
          " ",
          endpoint(dates.endIso, dates.endShort, dates.endTime)
        )
    );
};

const Facts = <M>(
  h: Html.H<M>,
  options: Readonly<{ hero: EventHero; t: Translator }>
) => {
  const { hero, t } = options;
  const viewOnMap = t.t("View on map ↗");

  return h.div
    .class(
      "flex flex-col items-start gap-2 text-sm sm:gap-3 lg:col-start-2 lg:row-start-1 lg:row-span-3"
    )
    .children(
      IslandSlot(h, "event-calendar"),
      h.div.class("flex items-center gap-2").children(
        h.div
          .class(
            "w-8 h-8 bg-bg-tertiary rounded-lg flex items-center justify-center"
          )
          .children(Icon(h, queueListMini, "w-4 h-4 text-foreground-muted")),
        h.div
          .class(
            "font-medium leading-none text-foreground tabular-nums whitespace-nowrap"
          )
          .children(
            `${hero.scheduledCount} `,
            h.span.class("font-normal text-foreground-muted").children(
              t.n("Session", "Sessions", hero.scheduledCount, {
                counter: hero.scheduledCount,
              })
            )
          )
      ),
      hero.addressLines.length > 0 &&
        h.a
          .attr(
            "href",
            `https://www.google.com/maps/search/?api=1&query=${hero.addressQuery}`
          )
          .attr("target", "_blank")
          .attr("rel", "noopener")
          .attr("title", viewOnMap)
          .class("group flex items-start gap-2")
          .children(
            h.div
              .class(
                "w-8 h-8 bg-teal-100 dark:bg-teal-900/30 rounded-lg flex items-center justify-center shrink-0"
              )
              .children(Icon(h, mapPinMini, "w-4 h-4 text-teal-600")),
            h.div
              .class(
                "font-medium leading-snug pt-1.5 text-foreground group-hover:underline decoration-dotted underline-offset-4"
              )
              .children(
                ...hero.addressLines.flatMap((line, index) =>
                  index === 0 ? [line] : [h.br, line]
                ),
                h.span.class("sr-only").children(viewOnMap)
              )
          )
    );
};

const LargeLink = <M>(
  h: Html.H<M>,
  options: Readonly<{ href: string; text: string; variant: string }>
) =>
  h.a
    .attr("href", options.href)
    .class(`btn ${options.variant} px-6 py-3 text-base`)
    .children(h.span.class("btn-label").children(options.text));

const Ctas = <M>(
  h: Html.H<M>,
  options: Readonly<{
    hasEnrollableSessions: boolean;
    hero: EventHero;
    t: Translator;
  }>
) => {
  const { hero, t } = options;

  return h.div
    .class(
      "flex flex-wrap gap-3 [&>.btn]:whitespace-nowrap max-sm:[&>.btn]:grow max-sm:[&>.btn]:basis-44 lg:row-start-3 print:hidden"
    )
    .children(
      LargeLink(h, {
        href: "#schedule-region",
        text: t.t("View the program"),
        variant: "btn-primary",
      }),
      options.hasEnrollableSessions &&
        !hero.isEnded &&
        LargeLink(h, {
          href: "?enrollment=1#schedule-region",
          text: t.t("Sign up for sessions"),
          variant: "btn-secondary",
        }),
      hero.coverUrl === "" && HeroTools(h, { hero, onCover: false, t })
    );
};

export const HERO_DESCRIPTION = "hero-description";

export const Hero = <M>(
  h: Html.H<M>,
  options: Readonly<{
    hasEnrollableSessions: boolean;
    hero: EventHero;
    t: Translator;
  }>
) => {
  const { hero, t } = options;

  return h.div
    .class(
      "relative mb-6 bg-bg-secondary max-sm:breakout sm:mb-8 sm:rounded-3xl sm:shadow-(--shadow-elevated) print:mb-4 print:shadow-none print:bg-transparent"
    )
    .attr("data-event-hero", "")
    .children(
      hero.coverUrl !== "" &&
        h.div
          .class("relative sm:h-72 print:hidden")
          .attr("data-event-cover", "")
          .children(
            h.img
              .attr("src", hero.coverUrl)
              .attr(
                "alt",
                t.t("Cover image for %(event_name)s", { event_name: hero.name })
              )
              .class(
                "block h-auto w-full sm:h-full sm:rounded-t-3xl sm:object-cover"
              ),
            h.div
              .class(
                cx(
                  "absolute right-4 sm:right-8",
                  hero.coverButtonsAtBottom
                    ? "bottom-4 sm:bottom-8"
                    : "top-4 sm:top-8"
                )
              )
              .children(HeroTools(h, { hero, onCover: true, t }))
          ),
      h.div.class("px-4 py-6 sm:p-8 print:p-0").children(
        h.div
          .class(
            "flex flex-col lg:flex-row lg:items-start lg:justify-between gap-6"
          )
          .children(
            h.div
              .class("flex-1 grid gap-y-5 lg:grid-cols-[1fr_auto] lg:gap-x-8")
              .children(
                h.div
                  .class("flex items-center flex-wrap gap-x-3 gap-y-2")
                  .children(
                    h.h1
                      .class("text-3xl sm:text-4xl font-bold text-foreground")
                      .children(hero.name),
                    h.div
                      .class("flex flex-wrap items-center gap-2 print:hidden")
                      .children(
                        ...hero.statusPills.map((pill) =>
                          StatusPillView(h, pill)
                        )
                      )
                  ),
                hero.descriptionHtml !== "" &&
                  RawHtml(h, {
                    className:
                      "prose prose-lg dark:prose-invert max-w-2xl text-foreground-muted prose-p:text-foreground-muted prose-p:leading-normal prose-li:text-foreground-muted prose-headings:text-foreground-muted",
                    slot: HERO_DESCRIPTION,
                  }),
                Facts(h, { hero, t }),
                Ctas(h, {
                  hasEnrollableSessions: options.hasEnrollableSessions,
                  hero,
                  t,
                })
              )
          )
      )
    );
};

export const EnrollmentNotices = <M>(
  h: Html.H<M>,
  notices: readonly string[]
) =>
  notices.map((notice) =>
    h.p
      .key(notice)
      .class("mb-3 flex gap-1.5 text-sm text-info-text print:hidden")
      .children(
        Icon(h, informationCircleMini, "size-4 shrink-0 mt-0.5"),
        h.span.children(
          ...notice
            .split("\n")
            .flatMap((line, index) => (index === 0 ? [line] : [h.br, line]))
        )
      )
  );
