import { useEffect, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";

import type { Day } from "./schedule";

import { DayFoldToggle } from "../../tessera/DayFoldToggle";

const DAY_SECONDS = 24 * 60 * 60;
const noSubscribe = () => () => undefined;

/**
 * Which days are folded: Django's schedule-fold.ts rule, days before the event's
 * programme today, unless only one day is shown or every day is over. The server
 * applies it to the first paint; the visitor's clock re-checks it after hydration,
 * which changes nothing unless the two clocks disagree on the date.
 */
export function useDayFolds(days: Day[]) {
  const [folded, setFolded] = useState<Set<string>>(
    () => new Set(days.filter((day) => day.folded).map((day) => day.key)),
  );
  const lastPastStart = useSyncExternalStore(
    noSubscribe,
    () => {
      const now = Date.now() / 1000;
      let latest = -Infinity;
      for (const day of days) {
        if (day.start + DAY_SECONDS <= now) latest = Math.max(latest, day.start);
      }
      return latest;
    },
    () => null,
  );
  const [checkedDays, setCheckedDays] = useState<Day[] | null>(null);
  if (lastPastStart !== null && days !== checkedDays) {
    setCheckedDays(days);
    const past = days.filter((day) => day.start <= lastPastStart);
    if (days.length > 1 && past.length < days.length) {
      setFolded(new Set(past.map((day) => day.key)));
    }
  }
  useEffect(() => {
    const unfold = (event: Event) => {
      const section =
        event.target instanceof Element ? event.target.closest("[data-schedule-day]") : null;
      const key = section?.getAttribute("data-schedule-day");
      if (key) {
        flushSync(() =>
          setFolded((current) => {
            if (!current.has(key)) {
              return current;
            }
            const next = new Set(current);
            next.delete(key);
            return next;
          }),
        );
      }
    };
    document.addEventListener("schedule:jump", unfold);
    return () => document.removeEventListener("schedule:jump", unfold);
  }, []);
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

/** Django's `components/day-fold-toggle.html` over a day the page folds itself. */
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
    <DayFoldToggle
      name={day.name}
      date={day.date}
      expanded={open}
      onToggle={onToggle}
      controls={controls}
      className={block ? "flex w-full" : "inline-flex"}
    />
  );
}
