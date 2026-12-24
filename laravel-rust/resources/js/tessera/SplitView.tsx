import type { ReactNode } from "react";

import { Link } from "@inertiajs/react";

import { Icon } from "../components/Icon";
import { arrowLeftOutline } from "../components/icons";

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

/** Django's `components/split_view_row.html`: one row of the list; the page lays out its inside. */
export const SPLIT_VIEW_ROW =
  "rounded-xl px-3 py-2.5 hover:bg-bg-tertiary aria-[current=page]:bg-primary-light focus-visible:outline-2 focus-visible:outline-border-focus";

/**
 * Django's `{% split_view_back %}` (`components/split_view_back.html`): back to the list, on a
 * screen too narrow to show it beside the item.
 */
export function SplitViewBack({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      className="lg:hidden inline-flex items-center gap-1 text-sm text-foreground-secondary"
    >
      <Icon icon={arrowLeftOutline} className="w-4 h-4" />
      {label}
    </Link>
  );
}
