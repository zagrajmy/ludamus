import { useEffect, useState } from "react";
import { flushSync } from "react-dom";

import type { Day } from "./schedule";

import { DayFoldToggle } from "../../tessera/DayFoldToggle";

const DAY_SECONDS = 24 * 60 * 60;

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
  useEffect(() => {
    const now = Date.now() / 1000;
    const past = days.filter((day) => day.start + DAY_SECONDS <= now);
    if (days.length < 2 || past.length === days.length) {
      return;
    }
    const keys = past.map((day) => day.key);
    setFolded((current) =>
      keys.length === current.size && keys.every((key) => current.has(key))
        ? current
        : new Set(keys),
    );
  }, [days]);
  // A jump to an hour (the rail's) announces its target first; a folded day opens, and is laid
  // out, before the scroll that follows.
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
