import { Link } from "@inertiajs/react";
import { createContext, type MouseEvent, type ReactNode, useContext } from "react";

import { Icon, type IconData } from "../components/Icon";
import { cx } from "./cx";

type Variant = "underline" | "segment";

/** Django's `tabs.py` puts the variant in the context once; each `{% tab %}` reads it. */
const VariantContext = createContext<Variant>("underline");

const TAB = {
  underline:
    "tab-nav-link inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-t-lg px-4 py-2 text-sm font-medium text-foreground-muted transition-colors aria-[selected=false]:hover:bg-warm-100 aria-[selected=false]:hover:text-foreground dark:aria-[selected=false]:hover:bg-bg-tertiary aria-selected:relative aria-selected:z-10 aria-selected:-mb-px aria-selected:bg-bg-secondary aria-selected:py-2.5 aria-selected:text-foreground aria-selected:shadow-[0_-1px_3px_0_rgba(0,0,0,0.06)]",
  segment:
    "flex items-center gap-1.5 rounded-xl px-3 py-1.5 sm:py-2 text-sm font-semibold whitespace-nowrap text-foreground-muted transition-colors hover:text-foreground aria-selected:bg-bg-secondary aria-selected:text-foreground aria-selected:shadow-sm",
} as const;

/**
 * Django's `{% tabs %}`: a row of tabs that are links, each to its own page; the active one is
 * `aria-selected`. `tabs.css` draws the underline row's scroll fade.
 *
 * NOTE: anchors, not `@ui-sdk/react/tabs`: these tabs navigate, and that primitive switches
 * panels on one page.
 */
export function Tabs({
  variant = "underline",
  label,
  className,
  children,
}: {
  variant?: Variant;
  /** The tab list's accessible name. */
  label?: string;
  className?: string;
  children: ReactNode;
}) {
  if (variant === "segment") {
    return (
      <VariantContext value={variant}>
        <nav
          role="tablist"
          aria-label={label}
          className={cx(
            "inline-flex items-stretch gap-0.5 rounded-2xl border border-border bg-bg-tertiary p-1",
            className,
          )}
        >
          {children}
        </nav>
      </VariantContext>
    );
  }
  return (
    <div className="tab-nav-scroll">
      <nav
        role="tablist"
        aria-label={label}
        className={cx("tab-nav flex items-end gap-1", className)}
      >
        {children}
      </nav>
    </div>
  );
}

const modified = (event: MouseEvent) =>
  event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;

/**
 * Django's `{% tab %}`: one tab of `Tabs`, in its variant, a link to the tab's page, an Inertia
 * visit. A tab that switches a view in place (`pushState`) passes `onClick` and calls
 * `preventDefault()`, which stops the visit; a modified click (a new tab, a new window) never
 * reaches `onClick`, so the browser opens the address.
 */
export function Tab({
  tabKey,
  href,
  active,
  icon,
  onClick,
  children,
}: {
  tabKey: string;
  href: string;
  active: boolean;
  icon?: IconData;
  onClick?: (event: MouseEvent) => void;
  children: ReactNode;
}) {
  const variant = useContext(VariantContext);
  return (
    <Link
      href={href}
      role="tab"
      aria-selected={active}
      data-tab={tabKey}
      className={TAB[variant]}
      onClick={onClick && ((event) => modified(event) || onClick(event))}
    >
      {icon && <Icon icon={icon} className="w-4 h-4" />}
      {children}
    </Link>
  );
}

/**
 * Django's `{% tab_shell %}`: a bordered panel whose top bar holds the tabs and whose body
 * holds the active tab's page.
 */
export function TabShell({
  tabs,
  bodyClassName,
  children,
}: {
  tabs: ReactNode;
  bodyClassName?: string;
  children: ReactNode;
}) {
  return (
    <div className="tab-shell flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border">
      <div className="tab-shell-bar bg-warm-150 px-3 pt-3 border-b border-border dark:bg-bg-tertiary [&_.tab-nav-link[aria-selected=true]]:border-border [&_.tab-nav-link[aria-selected=true]]:border-b-0 [&_.tab-nav-link[aria-selected=true]]:border">
        {tabs}
      </div>
      <div
        className={cx(
          "tab-shell-body flex-1 bg-bg-secondary px-3 py-4 shadow-[0_-1px_16px_0_rgba(0,0,0,0.06)] sm:px-4 sm:py-6 lg:px-6",
          bodyClassName,
        )}
      >
        {children}
      </div>
    </div>
  );
}
