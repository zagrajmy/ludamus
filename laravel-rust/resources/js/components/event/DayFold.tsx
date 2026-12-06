import type { Day } from "./schedule";

import { Icon } from "../Icon";
import { chevronDownMini } from "../icons";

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
