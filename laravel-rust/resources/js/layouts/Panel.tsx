import { Link, router, usePage } from "@inertiajs/react";
import { type ReactNode, useEffect, useState } from "react";

import { Icon } from "../components/Icon";
import {
  calendarDaysOutline,
  checkCircleOutline,
  cog6ToothOutline,
  documentTextOutline,
  exclamationTriangleOutline,
  homeOutline,
  rectangleStackOutline,
  tagOutline,
  userGroupOutline,
  xMarkOutline,
} from "../components/icons";
import { useT } from "../i18n";
import { Shell, type ShellProps } from "./Shell";

export type EventOption = { id: number; slug: string; name: string };

export type Chrome = { events: EventOption[]; event: EventOption };

type NavKey =
  | "index"
  | "session-config"
  | "proposals"
  | "facilitators"
  | "tracks"
  | "timetable"
  | "settings";

function SidebarLink({
  href,
  icon,
  label,
  active,
}: {
  href: string;
  icon: typeof homeOutline;
  label: string;
  active: boolean;
}) {
  return (
    <a
      href={href}
      aria-current={active ? "page" : undefined}
      title={label}
      className="flex text-sm items-center px-2 py-3 text-foreground-secondary hover:bg-bg-secondary hover:text-foreground dark:hover:bg-bg-tertiary aria-[current=page]:text-foreground aria-[current=page]:bg-bg-secondary dark:aria-[current=page]:bg-bg-tertiary rounded-lg transition hover:duration-0"
    >
      <Icon icon={icon} className="size-4.5 mr-2" />
      <span>{label}</span>
    </a>
  );
}

function Sidebar({ chrome, active }: { chrome: Chrome; active: NavKey }) {
  const { t, tc } = useT();
  const base = `/panel/event/${chrome.event.slug}`;
  const link = (key: NavKey, path: string, icon: typeof homeOutline, label: string) => (
    <SidebarLink href={`${base}/${path}`} icon={icon} label={label} active={key === active} />
  );
  return (
    <aside className="hidden lg:block w-64 shrink-0 overflow-y-auto border-r border-border bg-bg-tertiary dark:bg-bg-secondary">
      <div className="sticky top-0 z-10 flex items-center gap-1 bg-bg-tertiary p-2 pt-4 dark:bg-bg-secondary">
        <label htmlFor="eventSelector" className="sr-only">
          {t("Event")}
        </label>
        <select
          id="eventSelector"
          className="w-full appearance-none text-ellipsis bg-bg-secondary border border-border text-foreground rounded-lg pl-3 pr-8 py-2 text-sm"
          value={chrome.event.slug}
          onChange={(event) => router.visit(`/panel/event/${event.target.value}/`)}
        >
          {chrome.events.map((option) => (
            <option key={option.id} value={option.slug}>
              {option.name}
            </option>
          ))}
        </select>
      </div>
      <nav aria-label={t("Panel sections")} className="px-2 pb-2 gap-0.5 flex flex-col">
        {link("index", "", homeOutline, t("Dashboard"))}
        <p className="mt-3 px-2 text-xs font-semibold uppercase tracking-wide text-foreground-muted">
          {t("Program")}
        </p>
        {link("session-config", "cfp/", rectangleStackOutline, t("Session configuration"))}
        {link("proposals", "proposals/", documentTextOutline, t("Proposals"))}
        {link("facilitators", "facilitators/", userGroupOutline, t("Facilitators"))}
        <p className="mt-3 px-2 text-xs font-semibold uppercase tracking-wide text-foreground-muted">
          {tc("Sidebar category", "Schedule")}
        </p>
        {link("tracks", "tracks/", tagOutline, t("Tracks"))}
        {link("timetable", "timetable/", calendarDaysOutline, t("Schedule"))}
        <p className="mt-3 px-2 text-xs font-semibold uppercase tracking-wide text-foreground-muted">
          {t("Settings")}
        </p>
        {link("settings", "settings/", cog6ToothOutline, t("Event Settings"))}
      </nav>
    </aside>
  );
}

type Flash = { success?: string; error?: string };

/** Django's flash region: a success fades on its own, an error stays until dismissed. */
function FlashRegion() {
  const { t } = useT();
  const flash = usePage().flash as Flash;
  const [shown, setShown] = useState<Flash>(flash);
  useEffect(() => setShown(flash), [flash]);
  const entries = (["error", "success"] as const).filter((level) => shown[level]);
  return (
    <div className="flash-region" role="region" aria-live="polite" aria-label={t("Notifications")}>
      {entries.map((level) => (
        <div
          key={level}
          className={`alert backdrop-blur-lg flex items-center ${level === "error" ? "alert-danger" : "alert-success"}`}
          role={level === "error" ? "alert" : "status"}
        >
          <Icon
            icon={level === "error" ? exclamationTriangleOutline : checkCircleOutline}
            className="w-5 h-5 mr-3 shrink-0"
          />
          <span className="text-sm">{shown[level]}</span>
          <button
            type="button"
            className="ml-auto pl-3 shrink-0 opacity-70 hover:opacity-100 transition-opacity cursor-pointer"
            aria-label={t("Dismiss")}
            onClick={() => setShown((current) => ({ ...current, [level]: undefined }))}
          >
            <Icon icon={xMarkOutline} className="w-4 h-4" />
          </button>
        </div>
      ))}
    </div>
  );
}

/** Django's `panel/base.html`: the sidebar, the sticky page header and the content area. */
export function PanelLayout({
  shell,
  chrome,
  active,
  title,
  subtitle,
  actions,
  children,
}: {
  shell: ShellProps;
  chrome: Chrome;
  active: NavKey;
  title: string;
  subtitle: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Shell shell={shell} main="flex flex-1 w-full">
      <Sidebar chrome={chrome} active={active} />
      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="bg-bg-secondary border-border border-b px-3 sm:px-4 py-2 sm:py-3 sticky top-0 z-10">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 grow basis-48">
              <h2 className="text-[1.0625rem]/tight sm:text-xl font-bold text-foreground line-clamp-2 wrap-anywhere">
                {title}
              </h2>
              <p className="mt-1 text-foreground-muted text-sm lg:text-base text-pretty">
                {subtitle}
              </p>
            </div>
            {actions}
          </div>
        </header>
        <FlashRegion />
        <div className="relative z-0 flex min-h-0 flex-1 flex-col">{children}</div>
      </main>
    </Shell>
  );
}

/** Django's tab shell: a strip of link tabs over the page body. */
export function TabShell({
  tabs,
  children,
}: {
  tabs: { key: string; href: string; label: string; active: boolean }[];
  children: ReactNode;
}) {
  return (
    <div className="tab-shell flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="tab-shell-bar bg-warm-150 px-3 pt-1.5 border-b border-border dark:bg-bg-tertiary">
        <div className="tab-nav-scroll">
          <nav className="tab-nav flex items-end gap-1" role="tablist">
            {tabs.map((tab) => (
              <Link
                key={tab.key}
                href={tab.href}
                role="tab"
                aria-selected={tab.active}
                className="tab-nav-link inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-t-lg px-4 py-2 text-sm font-medium text-foreground-muted transition-colors aria-[selected=false]:hover:bg-warm-100 aria-[selected=false]:hover:text-foreground aria-selected:relative aria-selected:z-10 aria-selected:-mb-px aria-selected:border aria-selected:border-b-0 aria-selected:border-border aria-selected:bg-bg-secondary aria-selected:py-2.5 aria-selected:text-foreground"
              >
                {tab.label}
              </Link>
            ))}
          </nav>
        </div>
      </div>
      <div className="tab-shell-body flex-1 bg-bg-secondary px-3 py-4 sm:px-4 sm:py-6 lg:px-6">
        {children}
      </div>
    </div>
  );
}
