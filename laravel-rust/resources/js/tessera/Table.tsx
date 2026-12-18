import type { ComponentProps } from "react";

import { cx } from "./cx";

/**
 * Django's `{% tessera_table %}`: a table in a card that scrolls sideways when it must. `flush`
 * drops the card for a page that is one full-width table, keeping the rule under the last row.
 * The caller writes its own `<thead>` and `<tbody>`.
 */
export function Table({
  flush = false,
  className,
  children,
  ...rest
}: ComponentProps<"table"> & { flush?: boolean }) {
  return (
    <div className={flush ? "border-b border-border bg-bg-secondary" : "card overflow-hidden"}>
      <div className="overflow-x-auto">
        <table {...rest} className={cx("min-w-full divide-y divide-border", className)}>
          {children}
        </table>
      </div>
    </div>
  );
}
