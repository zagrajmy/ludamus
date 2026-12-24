import { Button as Press } from "@ui-sdk/react/button";

import { Icon } from "../components/Icon";
import { chevronDownMini } from "../components/icons";
import { cx } from "./cx";

/**
 * Django's `components/day-fold-toggle.html`: the disclosure a schedule day folds behind, its
 * weekday, muted date and a chevron that `schedule-fold.css` turns with `aria-expanded`.
 *
 * With `expanded` the page owns the state and `onToggle` flips it (the card and ledger days).
 * Without it the toggle starts expanded and a script flips it (`room-lanes.ts`, which reaches
 * the rooms grid's days through `data-day-fold`); `bar` adds the hooks it relabels the sticky
 * day bar by.
 *
 * NOTE: not `@ui-sdk/react/collapsible`: the rooms grid spreads a day over grid rows with no
 * element of its own to be the panel, and the ledger's panel is a sibling of the heading the
 * toggle sits in.
 */
export function DayFoldToggle({
  name,
  date,
  expanded,
  onToggle,
  controls,
  bar = false,
  className,
}: {
  name: string;
  date: string;
  expanded?: boolean;
  onToggle?: () => void;
  /** The id of what it folds, where that is one element. */
  controls?: string;
  bar?: boolean;
  /** Django's `extra_class`: display and hit area (`flex w-full`, `inline-flex`). */
  className?: string;
}) {
  return (
    <Press
      type="button"
      className={cx(
        "items-center gap-2 rounded-md px-2 py-1 text-left text-sm font-bold uppercase tracking-wide text-foreground-secondary transition-colors hover:bg-foreground/5 hover:text-foreground active:scale-100!",
        className,
      )}
      data-day-fold=""
      data-room-lanes-day-current={bar ? "" : undefined}
      data-fold-day={bar ? "0" : undefined}
      aria-controls={controls}
      aria-expanded={expanded ?? true}
      onClick={onToggle}
    >
      <span className="flex items-baseline gap-2">
        <span data-day-name="">{name}</span>{" "}
        <span
          className="text-xs font-medium normal-case tracking-normal text-foreground-muted"
          data-day-date=""
        >
          {date}
        </span>
      </span>
      <span className="day-fold-chevron ms-auto text-foreground-muted print:hidden">
        <Icon icon={chevronDownMini} className="w-4 h-4" />
      </span>
    </Press>
  );
}
