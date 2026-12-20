import type { ReactNode } from "react";

/**
 * Django's `{% split_view %}` (`components/split_view.html`): the list, and beside it on a wide
 * screen the item it opened; without one, the list alone, no wider than `max-w-2xl`.
 */
export function SplitView({ opened, children }: { opened: boolean; children: ReactNode }) {
  return (
    <div
      className={`grid gap-6 items-start ${opened ? "lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]" : "max-w-2xl"}`}
    >
      {children}
    </div>
  );
}

/**
 * Django's `{% split_view_list %}` (`components/split_view_list.html`): the list column, hidden
 * on a narrow screen while an item is opened.
 */
export function SplitViewList({ opened, children }: { opened: boolean; children: ReactNode }) {
  return <div className={`flex flex-col ${opened ? "hidden lg:flex" : ""}`}>{children}</div>;
}
