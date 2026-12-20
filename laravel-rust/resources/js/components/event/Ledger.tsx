import { memo, useEffect, useMemo, useRef } from "react";

import { useBookmark } from "../../bookmarks";
import { useT } from "../../i18n";
import { GuildMark } from "../GuildMark";
import { AgeMark, CompactAvailability } from "./Availability";
import { Bookmark } from "./Bookmark";
import { DayFold, useDayFolds } from "./DayFold";
import {
  type Day,
  placedByDay,
  type Session,
  sessionAttributes,
  slotsOf,
  type Tile,
} from "./schedule";
import { SessionLink } from "./SessionLink";

/** Where the event's clock lives, for schedule-now.ts: Django's compact schedule stamps the same. */
export const scheduleClock = {
  "data-event-time-zone": "Europe/Warsaw",
  "data-day-starts-at": "6",
};

// Memoised: a keystroke in the search box flips `hidden` on the rows it changes, not all of them.
const LedgerRow = memo(function LedgerRow({
  session,
  tile,
  dayKey,
  hidden,
  onOpen,
}: {
  session: Session;
  tile: Tile;
  dayKey: string;
  hidden: boolean;
  onOpen: (session: Session) => void;
}) {
  // The row carries its own day: an overnight session has one row under each.
  const marks = useBookmark(session);
  return (
    <article
      className="min-w-0"
      hidden={hidden}
      data-session-wrapper=""
      data-session-card={session.id}
    >
      <div
        className="session group/row relative flex flex-wrap items-center gap-x-2 rounded-lg px-2 py-2 max-sm:pl-12 sm:flex-nowrap sm:gap-x-3 transition-colors has-[a:hover]:duration-0 has-[a:hover]:bg-bg-tertiary dark:has-[a:hover]:bg-bg-tertiary/50 max-sm:has-[.bookmark-affordance]:pr-11 data-ended:opacity-65 data-ended:has-[a:hover]:opacity-100"
        {...sessionAttributes(session)}
        data-no-morph=""
        data-bookmarked={String(marks.bookmarked)}
        data-day={dayKey}
      >
        <SessionLink session={session} onOpen={onOpen} className="rounded-lg" />
        <span className="w-8 shrink-0 whitespace-nowrap text-[0.7rem] tabular-nums text-foreground-secondary max-sm:absolute max-sm:left-2 max-sm:top-1/2 max-sm:-translate-y-1/2 sm:w-28 sm:pt-1.5">
          {tile.startLabel}
          <span className="hidden sm:inline">–</span>
          <span className="block sm:inline">{tile.endLabel}</span>
        </span>
        <span className="flex min-w-0 flex-1 items-baseline gap-x-1.5">
          <span className="truncate text-sm font-semibold text-foreground">{session.title}</span>
          <GuildMark guild={session.guild} size="size-4" className="self-center relative" />
          <span className="truncate text-xs text-foreground-muted">{session.host}</span>
        </span>
        <span
          className="shrink-0 text-xs text-foreground-muted max-sm:basis-full sm:whitespace-nowrap sm:text-right"
          title={session.path}
        >
          {session.room}
          {session.duration !== "" && ` · ${session.duration}`}
          <AgeMark minAge={session.minAge} />
          {session.availability !== "no-enrollment" && (
            <>
              {" "}
              <span className="print:hidden">
                · <CompactAvailability session={session} />
              </span>
            </>
          )}
        </span>
        <Bookmark
          session={session}
          wrapper="z-20 shrink-0 self-center pointer-events-auto max-sm:absolute max-sm:right-1 max-sm:top-1/2 max-sm:-translate-y-1/2"
        />
        <span className="sr-only">{session.description}</span>
      </div>
    </article>
  );
});

/**
 * Django's `event-timeline.ts`: the rail is a slider. A pointer pressed on it follows the
 * pointer's height to the nearest hour marker until it lets go, wherever it has strayed to.
 */
function useScrub(rail: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const element = rail.current;
    if (element === null) {
      return undefined;
    }
    const abort = new AbortController();
    const { signal } = abort;
    let pointer: number | null = null;
    let active: HTMLAnchorElement | null = null;
    let swallow = false;
    const links = () => [...element.querySelectorAll<HTMLAnchorElement>("a[href^='#slot-']")];
    const jump = (link: HTMLAnchorElement) => {
      const target = document.getElementById(link.getAttribute("href")?.slice(1) ?? "");
      target?.dispatchEvent(new Event("schedule:jump", { bubbles: true }));
      target?.scrollIntoView({ behavior: "auto", block: "start" });
      active = link;
    };
    const scrubTo = (clientY: number) => {
      let nearest: HTMLAnchorElement | null = null;
      let best = Number.POSITIVE_INFINITY;
      for (const link of links()) {
        const rect = link.getBoundingClientRect();
        const distance = Math.abs(rect.top + rect.height / 2 - clientY);
        if (distance < best) {
          best = distance;
          nearest = link;
        }
      }
      if (nearest !== null && nearest !== active) {
        jump(nearest);
      }
    };
    element.addEventListener("pointerdown", (event) => {
      if ((event.pointerType === "mouse" && event.button !== 0) || pointer !== null) {
        return;
      }
      pointer = event.pointerId;
      swallow = true;
      scrubTo(event.clientY);
    });
    globalThis.addEventListener(
      "pointermove",
      (event) => {
        if (pointer !== event.pointerId) {
          return;
        }
        element.classList.add("is-scrubbing");
        scrubTo(event.clientY);
      },
      { signal },
    );
    const end = (event: PointerEvent) => {
      if (pointer !== event.pointerId) {
        return;
      }
      pointer = null;
      element.classList.remove("is-scrubbing");
      // A real drag synthesizes one trailing click on the marker under the pointer.
      setTimeout(() => {
        swallow = false;
      }, 0);
    };
    globalThis.addEventListener("pointerup", end, { signal });
    globalThis.addEventListener("pointercancel", end, { signal });
    // A long press must not open the current page in a new tab.
    element.addEventListener("contextmenu", (event) => event.preventDefault());
    element.addEventListener(
      "click",
      (event) => {
        if (swallow) {
          swallow = false;
          event.preventDefault();
          event.stopPropagation();
        }
      },
      { capture: true },
    );
    return () => abort.abort();
  }, [rail]);
}

export function HourRail({
  days,
  slots,
}: {
  days: Day[];
  slots: { hour: number; label: string }[][];
}) {
  const { t } = useT();
  const rail = useRef<HTMLElement>(null);
  useScrub(rail);
  return (
    <nav
      ref={rail}
      className="schedule-rail print:hidden sticky top-14.5 max-h-[calc(100dvh-6rem)] shrink-0 select-none self-start overflow-y-auto py-1 text-foreground-muted max-sm:hidden"
      aria-label={t("Jump to time")}
    >
      {days.map((day, index) =>
        slots[index].length === 0 ? null : (
          <div key={day.key}>
            <span className="block px-1.5 pt-2 pb-0.5 text-center text-[0.625rem] font-bold uppercase text-foreground-secondary">
              {day.abbreviation}
            </span>
            {slots[index].map((slot) => (
              <a
                key={slot.hour}
                className="block rounded px-1.5 py-px text-center text-xs tabular-nums leading-snug hover:text-foreground"
                href={`#slot-${slot.hour}`}
                draggable={false}
                aria-label={t("Jump to %(day)s %(time)s", { day: day.name, time: slot.label })}
              >
                {slot.label.split(":")[0]}
              </a>
            ))}
          </div>
        ),
      )}
    </nav>
  );
}

/** Django's compact schedule: one ledger row per session, by day and start hour, with an hour rail. */
export function Ledger({
  sessions,
  days,
  visible,
  onOpen,
}: {
  sessions: Session[];
  days: Day[];
  visible: Set<number>;
  onOpen: (session: Session) => void;
}) {
  const { folded, toggle } = useDayFolds(days);
  // Every row stays rendered and a filter hides what it leaves out, as Django's session-filters
  // does: the clock's seam and the tests' row handles hold on to rows, not to positions.
  const allSlots = useMemo(() => placedByDay(sessions, days).map(slotsOf), [sessions, days]);
  const railSlots = allSlots.map((slots) =>
    slots.filter((slot) => slot.items.some(({ session }) => visible.has(session.id))),
  );
  return (
    <div className="-mx-4 sm:mx-0" {...scheduleClock}>
      <div className="flex items-start sm:gap-1">
        <div className="min-w-0 flex-1">
          {days.map((day, index) => {
            const slots = allSlots[index];
            if (slots.length === 0) {
              return null;
            }
            const open = !folded.has(day.key);
            const panel = `schedule-day-${day.key}`;
            return (
              <section
                key={day.key}
                data-schedule-day={day.key}
                data-day={day.key}
                data-folded={open ? undefined : ""}
                hidden={railSlots[index].length === 0}
                className="mb-6 border-y border-border bg-bg-secondary px-2 pt-3 pb-2 last:mb-0 sm:rounded-2xl sm:border sm:px-3"
              >
                <h3 className="mb-2 border-b border-border pb-1 text-sm font-bold uppercase tracking-wide text-foreground-secondary print:break-after-avoid">
                  <DayFold
                    day={day}
                    open={open}
                    controls={panel}
                    onToggle={() => toggle(day.key)}
                  />
                </h3>
                <div id={panel} hidden={!open} data-day-panel="">
                  {slots.map((slot) => (
                    <div
                      key={slot.hour}
                      hidden={!slot.items.some(({ session }) => visible.has(session.id))}
                      className="time-slot-section scroll-mt-24 [content-visibility:auto] [contain-intrinsic-size:auto_7.5rem] [overflow-clip-margin:1rem]"
                      id={`slot-${slot.hour}`}
                    >
                      <div className="px-2 pt-3 pb-1 text-[0.7rem] font-bold tabular-nums tracking-wide text-foreground-muted">
                        {slot.label}
                      </div>
                      <div className="session-grid divide-y-visible relative">
                        {slot.items.map(({ session, tile }) => (
                          <LedgerRow
                            key={`${session.id}-${tile.day}`}
                            session={session}
                            tile={tile}
                            dayKey={day.key}
                            hidden={!visible.has(session.id)}
                            onOpen={onOpen}
                          />
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
        <HourRail days={days} slots={railSlots} />
      </div>
    </div>
  );
}
