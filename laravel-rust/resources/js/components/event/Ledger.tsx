import { useState } from "react";

import { useT } from "../../i18n";
import { AgeMark, CompactAvailability } from "./Availability";
import { DayFold } from "./DayFold";
import { type Day, placedByDay, type Session, slotsOf, type Tile } from "./schedule";
import { SessionLink } from "./SessionLink";

function LedgerRow({
  session,
  tile,
  onOpen,
}: {
  session: Session;
  tile: Tile;
  onOpen: (session: Session) => void;
}) {
  return (
    <article className="min-w-0" data-session-wrapper="" data-session-card={session.id}>
      <div
        className="session group/row relative flex flex-wrap items-center gap-x-2 rounded-lg px-2 py-2 max-sm:pl-12 sm:flex-nowrap sm:gap-x-3 transition-colors has-[a:hover]:duration-0 has-[a:hover]:bg-bg-tertiary dark:has-[a:hover]:bg-bg-tertiary/50 data-ended:opacity-65 data-ended:has-[a:hover]:opacity-100"
        {...session.data}
      >
        <SessionLink session={session} onOpen={onOpen} className="rounded-lg" />
        <span className="w-8 shrink-0 whitespace-nowrap text-[0.7rem] tabular-nums text-foreground-secondary max-sm:absolute max-sm:left-2 max-sm:top-1/2 max-sm:-translate-y-1/2 sm:w-28 sm:pt-1.5">
          {tile.startLabel}
          <span className="hidden sm:inline">–</span>
          <span className="block sm:inline">{tile.endLabel}</span>
        </span>
        <span className="flex min-w-0 flex-1 items-baseline gap-x-1.5">
          <span className="truncate text-sm font-semibold text-foreground">{session.title}</span>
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
        <span className="sr-only">{session.description}</span>
      </div>
    </article>
  );
}

export function HourRail({
  days,
  slots,
}: {
  days: Day[];
  slots: { hour: number; label: string }[][];
}) {
  const { t } = useT();
  return (
    <nav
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
  const [folded, setFolded] = useState<Set<string>>(new Set());
  const daySlots = placedByDay(sessions, days).map((placed) =>
    slotsOf(placed.filter((item) => visible.has(item.session.id))),
  );
  return (
    <div className="-mx-4 sm:mx-0">
      <div className="flex items-start sm:gap-1">
        <div className="min-w-0 flex-1">
          {days.map((day, index) => {
            const slots = daySlots[index];
            if (slots.length === 0) {
              return null;
            }
            const open = !folded.has(day.key);
            const panel = `schedule-day-${day.key}`;
            return (
              <section
                key={day.key}
                className="mb-6 border-y border-border bg-bg-secondary px-2 pt-3 pb-2 last:mb-0 sm:rounded-2xl sm:border sm:px-3"
              >
                <h3 className="mb-2 border-b border-border pb-1 text-sm font-bold uppercase tracking-wide text-foreground-secondary">
                  <DayFold
                    day={day}
                    open={open}
                    controls={panel}
                    onToggle={() => {
                      const next = new Set(folded);
                      if (open) {
                        next.add(day.key);
                      } else {
                        next.delete(day.key);
                      }
                      setFolded(next);
                    }}
                  />
                </h3>
                <div id={panel} hidden={!open}>
                  {slots.map((slot) => (
                    <div
                      key={slot.hour}
                      className="time-slot-section scroll-mt-24"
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
        <HourRail days={days} slots={daySlots} />
      </div>
    </div>
  );
}
