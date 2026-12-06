import { useEffect, useState } from "react";

import { Icon } from "../Icon";
import { chevronDownMini } from "../icons";
import { type Day, placedByDay, type Session } from "./schedule";

/**
 * Which days are folded. A day whose programme is over arrives folded, unless
 * the whole convention is over; read on the client, whose clock the visitor sees.
 */
export function useDayFolds(sessions: Session[], days: Day[]) {
  const [folded, setFolded] = useState<Set<string>>(new Set());
  useEffect(() => {
    const now = Date.now() / 1000;
    const ends = placedByDay(sessions, days).map((placed) =>
      placed.length === 0 ? Infinity : Math.max(...placed.map(({ tile }) => tile.end)),
    );
    const finished = days.filter((_, index) => (ends[index] ?? Infinity) <= now);
    if (finished.length > 0 && finished.length < days.length) {
      setFolded(new Set(finished.map((day) => day.key)));
    }
  }, [sessions, days]);
  const toggle = (key: string) =>
    setFolded((current) => {
      const next = new Set(current);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  return { folded, toggle };
}

/** Django's day heading button: the weekday, the date, and a chevron that folds the day away. */
export function DayFold({
  day,
  open,
  onToggle,
  controls,
  block = true,
}: {
  day: Day;
  open: boolean;
  onToggle: () => void;
  controls?: string;
  block?: boolean;
}) {
  return (
    <button
      type="button"
      className={`items-center gap-2 rounded-md px-2 py-1 text-left text-sm font-bold uppercase tracking-wide text-foreground-secondary transition-colors hover:bg-foreground/5 hover:text-foreground active:scale-100! ${block ? "flex w-full" : "inline-flex"}`}
      aria-controls={controls}
      aria-expanded={open}
      onClick={onToggle}
    >
      <span className="flex items-baseline gap-2">
        <span>{day.name}</span>
        <span className="text-xs font-medium normal-case tracking-normal text-foreground-muted">
          {day.date}
        </span>
      </span>
      <span
        className={`ms-auto text-foreground-muted print:hidden transition-transform ${open ? "" : "-rotate-90"}`}
      >
        <Icon icon={chevronDownMini} className="size-4" />
      </span>
    </button>
  );
}
