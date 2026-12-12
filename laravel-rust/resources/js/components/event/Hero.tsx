import { useEffect, useState } from "react";

import type { Hero } from "../../generated/Hero";
import type { StatusPill } from "../../generated/StatusPill";
import type { IconData } from "../Icon";

import { useT } from "../../i18n";
import { Icon } from "../Icon";
import {
  arrowDownTrayMini,
  arrowTopRightOnSquareMicro,
  calendarDaysMini,
  checkCircleMini,
  clockMini,
  lightBulbMini,
  mapPinMini,
  mapMini,
  printerMini,
  queueListMini,
  userPlusMini,
  ticketMini,
} from "../icons";

export type { Hero, StatusPill };

const TONES: Record<StatusPill["tone"], string> = {
  enrollment: "bg-coral-100 dark:bg-coral-900/30 text-coral-700 dark:text-coral-400",
  ended: "bg-neutral-200 dark:bg-neutral-700/30 text-foreground-secondary",
  live: "bg-teal-100 dark:bg-teal-900/30 text-teal-700 dark:text-teal-400",
  proposals: "bg-amber-100 dark:bg-amber-900/10 text-amber-700 dark:text-amber-400",
  upcoming: "bg-warm-200 dark:bg-warm-800/30 text-warm-700 dark:text-warm-400",
};

const PILL_ICONS: Record<string, IconData> = {
  "check-circle": checkCircleMini,
  clock: clockMini,
  "light-bulb": lightBulbMini,
  "user-plus": userPlusMini,
};

const MENU_ITEM =
  "flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium whitespace-nowrap cursor-pointer text-foreground-secondary transition-colors duration-150 hover:bg-bg-tertiary hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary";

function Dates({ hero }: { hero: Hero }) {
  const { tc } = useT();
  if (hero.sameDay) {
    return (
      <div className="font-medium leading-tight text-foreground">
        <time dateTime={hero.startIso}>{hero.dayLabel}</time>
        <div className="text-foreground-muted tabular-nums">
          <time dateTime={hero.startIso}>{hero.startTime}</time>
          <span aria-hidden="true">–</span>
          <span className="sr-only">{tc("date range", "to")}</span>
          <time dateTime={hero.endIso}>{hero.endTime}</time>
        </div>
      </div>
    );
  }
  return (
    <div className="font-medium leading-tight text-foreground">
      <time className="whitespace-nowrap" dateTime={hero.startIso}>
        {hero.startShort},{" "}
        <span className="text-foreground-muted tabular-nums">{hero.startTime}</span>
      </time>{" "}
      <span aria-hidden="true">–</span>
      <span className="sr-only">{tc("date range", "to")}</span>{" "}
      <time className="whitespace-nowrap" dateTime={hero.endIso}>
        {hero.endShort}, <span className="text-foreground-muted tabular-nums">{hero.endTime}</span>
      </time>
    </div>
  );
}

function CalendarMenu({ hero }: { hero: Hero }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) {
      return;
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        setOpen(false);
      }
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [open]);
  return (
    <div
      className="relative"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-controls="event-calendar-menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary rounded-lg flex items-center gap-2 text-left"
      >
        <div className="w-8 h-8 bg-coral-100 dark:bg-coral-900/30 rounded-lg flex items-center justify-center shrink-0">
          <Icon icon={calendarDaysMini} className="w-4 h-4 text-coral-600" />
        </div>
        <div className="text-box-trim-both" data-event-dates="">
          <Dates hero={hero} />
        </div>
        <span className="sr-only">{t("Add to calendar")}</span>
      </button>
      <div
        id="event-calendar-menu"
        hidden={!open}
        className="absolute top-full z-50 pt-2 left-1/2 -translate-x-1/2"
      >
        <div className="min-w-52 p-1 rounded-xl border border-border bg-bg-secondary shadow-(--shadow-elevated)">
          <a href={hero.googleCalendarUrl} className={MENU_ITEM} target="_blank" rel="noopener">
            <span aria-hidden="true" className="shrink-0 opacity-60">
              <Icon icon={calendarDaysMini} className="size-4" />
            </span>
            <span>{t("Google Calendar")}</span>
            <span aria-hidden="true" className="shrink-0 ml-auto pl-3 opacity-40">
              <Icon icon={arrowTopRightOnSquareMicro} className="size-3" />
            </span>
          </a>
          <a href={`/event/${hero.slug}/calendar.ics`} className={MENU_ITEM}>
            <span aria-hidden="true" className="shrink-0 opacity-60">
              <Icon icon={arrowDownTrayMini} className="size-4" />
            </span>
            <span>{t("Other calendars (.ics)")}</span>
          </a>
        </div>
      </div>
    </div>
  );
}

function Address({ hero }: { hero: Hero }) {
  const { t } = useT();
  if (hero.addressLines.length === 0) {
    return null;
  }
  return (
    <a
      href={`https://www.google.com/maps/search/?api=1&query=${hero.addressQuery}`}
      target="_blank"
      rel="noopener"
      title={t("View on map ↗")}
      className="group flex items-start gap-2"
    >
      <div className="w-8 h-8 bg-teal-100 dark:bg-teal-900/30 rounded-lg flex items-center justify-center shrink-0">
        <Icon icon={mapPinMini} className="w-4 h-4 text-teal-600" />
      </div>
      <div className="font-medium leading-snug pt-1.5 text-foreground group-hover:underline decoration-dotted underline-offset-4">
        {hero.addressLines.map((line, index) => (
          <span key={`${index}-${line}`}>
            {index > 0 && <br />}
            {line}
          </span>
        ))}
        <span className="sr-only">{t("View on map ↗")}</span>
      </div>
    </a>
  );
}

/** Django's `event/_hero_tools.html`: over a photo each button needs its own background. */
function HeroTools({
  hero,
  onCover,
  horizontal,
}: {
  hero: Hero;
  onCover: boolean;
  horizontal: boolean;
}) {
  const { t } = useT();
  const size = onCover ? "size-11 rounded-xl bg-bg-secondary" : "size-12 rounded-2xl";
  return (
    <div
      className={`flex gap-1 ${horizontal ? "flex-row" : "flex-col max-sm:basis-full sm:flex-row"}`}
    >
      <a
        href={hero.printUrl}
        className={`icon-btn shrink-0 justify-center overflow-hidden ${size}`}
        title={t("Print the program")}
      >
        <Icon icon={printerMini} className="size-5" />
        <span className="sr-only">{t("Print the program")}</span>
      </a>
      {hero.mapsUrl !== null && (
        <a
          href={hero.mapsUrl}
          className={`icon-btn shrink-0 justify-center overflow-hidden ${size}`}
          title={t("Venue maps")}
        >
          <Icon icon={mapMini} className="size-5" />
          <span className="sr-only">{t("Venue maps")}</span>
        </a>
      )}
    </div>
  );
}

export function EventHero({
  hero,
  sessionCount,
  hasEnrollableSessions,
}: {
  hero: Hero;
  sessionCount: number;
  hasEnrollableSessions: boolean;
}) {
  const { t, n } = useT();
  return (
    <div
      className="relative mb-6 bg-bg-secondary max-sm:breakout sm:mb-8 sm:rounded-3xl sm:shadow-(--shadow-elevated) print:mb-4 print:shadow-none print:bg-transparent"
      data-event-hero
    >
      {hero.coverUrl !== null && (
        // NOTE: phones show the whole cover at its natural aspect ratio; from sm upward it
        // becomes a fixed-height banner and crops vertically.
        <div className="relative sm:h-72 print:hidden" data-event-cover>
          <img
            src={hero.coverUrl}
            alt={t("Cover image for %(event_name)s").replace("%(event_name)s", hero.name)}
            className="block h-auto w-full sm:h-full sm:rounded-t-3xl sm:object-cover"
          />
          <div
            className={`absolute right-4 sm:right-8 ${hero.coverTools === "bottom" ? "bottom-4 sm:bottom-8" : "top-4 sm:top-8"}`}
          >
            <HeroTools hero={hero} onCover horizontal={hero.coverTools === "bottom"} />
          </div>
        </div>
      )}
      <div className="px-4 py-6 sm:p-8 print:p-0">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-6">
          <div className="flex-1 grid gap-y-5 lg:grid-cols-[1fr_auto] lg:gap-x-8">
            <div className="flex items-center flex-wrap gap-x-3 gap-y-2">
              <h1 className="text-3xl sm:text-4xl font-bold text-foreground">{hero.name}</h1>
              <div className="flex flex-wrap items-center gap-2 print:hidden">
                {hero.pills.map((pill) => (
                  <div
                    key={pill.label}
                    className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-sm font-medium ${TONES[pill.tone]}`}
                  >
                    {pill.icon !== null && PILL_ICONS[pill.icon] !== undefined && (
                      <Icon icon={PILL_ICONS[pill.icon]} className="w-4 h-4" />
                    )}
                    {pill.label}
                  </div>
                ))}
              </div>
            </div>
            {hero.descriptionHtml !== "" && (
              <div
                className="prose prose-lg dark:prose-invert max-w-2xl text-foreground-muted prose-p:text-foreground-muted prose-p:leading-normal prose-li:text-foreground-muted prose-headings:text-foreground-muted"
                // SAFETY: the handler renders this from the organizer's Markdown with raw HTML escaped.
                dangerouslySetInnerHTML={{ __html: hero.descriptionHtml }}
              />
            )}
            <div className="flex flex-col items-start gap-2 text-sm sm:gap-3 lg:col-start-2 lg:row-start-1 lg:row-span-3">
              <CalendarMenu hero={hero} />
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 bg-bg-tertiary rounded-lg flex items-center justify-center">
                  <Icon icon={queueListMini} className="w-4 h-4 text-foreground-muted" />
                </div>
                <div className="font-medium leading-none text-foreground tabular-nums whitespace-nowrap">
                  {sessionCount}{" "}
                  <span className="font-normal text-foreground-muted">
                    {n("Session", "Sessions", sessionCount)}
                  </span>
                </div>
              </div>
              <Address hero={hero} />
            </div>
            <div className="flex flex-wrap gap-3 [&>.btn]:whitespace-nowrap max-sm:[&>.btn]:grow max-sm:[&>.btn]:basis-44 lg:row-start-3 print:hidden">
              {hero.tickets.onSale && (
                <a
                  href={`/event/${hero.slug}/tickets/`}
                  className="btn btn-primary px-6 py-3 text-base"
                >
                  <Icon icon={ticketMini} className="w-5 h-5" />
                  <span className="btn-label">{t("Buy tickets")}</span>
                </a>
              )}
              <a
                href="#schedule-region"
                className={`btn ${hero.tickets.onSale ? "btn-secondary" : "btn-primary"} px-6 py-3 text-base`}
              >
                <span className="btn-label">{t("View the program")}</span>
              </a>
              {hero.tickets.viewerTickets > 0 ? (
                <a href="/crowd/profile/tickets/" className="btn btn-secondary px-6 py-3 text-base">
                  <Icon icon={ticketMini} className="w-5 h-5" />
                  <span className="btn-label">
                    {n("Your ticket", "Your tickets (%(counter)s)", hero.tickets.viewerTickets, {
                      counter: hero.tickets.viewerTickets,
                    })}
                  </span>
                </a>
              ) : (
                hero.tickets.hasTickets &&
                !hero.tickets.onSale && (
                  <a
                    href={`/event/${hero.slug}/tickets/`}
                    className="btn btn-secondary px-6 py-3 text-base"
                  >
                    <Icon icon={ticketMini} className="w-5 h-5" />
                    <span className="btn-label">{t("Tickets")}</span>
                  </a>
                )
              )}
              {hasEnrollableSessions && !hero.isEnded && (
                <a
                  href="?enrollment=1#schedule-region"
                  className="btn btn-secondary px-6 py-3 text-base"
                >
                  <span className="btn-label">{t("Sign up for sessions")}</span>
                </a>
              )}
              {hero.coverUrl === null && (
                <HeroTools hero={hero} onCover={false} horizontal={false} />
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
