import { router } from "@inertiajs/react";
import { Button as Press } from "@ui-sdk/react/button";
import { type ReactNode, useEffect, useState } from "react";

import type { EventOption } from "../generated/EventOption";
import type { SphereChrome } from "../generated/SphereChrome";

import { FlashRegion } from "../components/FlashRegion";
import { Icon, type IconData } from "../components/Icon";
import {
  arrowDownTrayOutline,
  arrowUpTrayOutline,
  banknotesOutline,
  buildingOffice2Outline,
  calendarDaysOutline,
  chevronDownOutline,
  cog6ToothOutline,
  documentTextOutline,
  homeOutline,
  identificationOutline,
  keyOutline,
  mapOutline,
  megaphoneOutline,
  noSymbolOutline,
  plusOutline,
  printerOutline,
  rectangleStackOutline,
  shieldCheckOutline,
  receiptPercentOutline,
  tagOutline,
  ticketOutline,
  userGroupOutline,
} from "../components/icons";
import { translator, useT } from "../i18n";
import { Tab, Tabs, TabShell as Shelled } from "../tessera/Tabs";
import { Shell, type ShellProps } from "./Shell";

/** The chrome of a page inside one event: the generated one, with the event chosen. */
export type Chrome = Omit<SphereChrome, "event"> & { event: EventOption };

export type { EventOption, SphereChrome };

type NavKey =
  | "index"
  | "session-config"
  | "proposals"
  | "facilitators"
  | "discounts"
  | "import"
  | "bans"
  | "errata"
  | "venues"
  | "tracks"
  | "timetable"
  | "settings"
  | "tickets"
  | "export"
  | "event-create"
  | "team"
  | "guilds"
  | "chats"
  | "sphere-settings"
  | "billing";

type Category = "program" | "schedule" | "live" | "sales" | "settings" | "sphere";

const CATEGORIES: Category[] = ["program", "schedule", "live", "sales", "settings", "sphere"];

const FOLD_KEY = "panel-sidebar-folded";

const categoryKey = (category: Category) => `panel-cat-${category}`;

const readStorage = (key: string): string | null => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};

const writeStorage = (key: string, value: string) => {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // NOTE: private windows refuse storage; the choice then lasts for this page only.
  }
};

type LinkSpec = { href: string; icon: IconData; label: string; nav?: NavKey; newTab?: boolean };

function SidebarLink({ link, active }: { link: LinkSpec; active: NavKey }) {
  return (
    <a
      href={link.href}
      aria-current={link.nav !== undefined && link.nav === active ? "page" : undefined}
      target={link.newTab ? "_blank" : undefined}
      rel={link.newTab ? "noopener" : undefined}
      title={link.label}
      className="flex text-sm items-center px-2 py-3 lg:folded:justify-center text-foreground-secondary hover:bg-bg-secondary hover:text-foreground dark:hover:bg-bg-tertiary aria-[current=page]:text-foreground aria-[current=page]:bg-bg-secondary dark:aria-[current=page]:bg-bg-tertiary rounded-lg transition hover:duration-0"
    >
      <Icon icon={link.icon} className="size-4.5 mr-2 lg:folded:mr-0" />
      <span className="lg:folded:hidden">{link.label}</span>
    </a>
  );
}

/** Django's `{% sidebar_cat %}`: a heading that folds its links, remembered per browser. */
function SidebarCategory({
  name,
  label,
  links,
  active,
  foldable,
  collapsed,
  onToggle,
  className,
}: {
  name: Category;
  label: string;
  links: LinkSpec[];
  active: NavKey;
  foldable: boolean;
  collapsed: boolean;
  onToggle: (name: Category) => void;
  className?: string;
}) {
  const folded = foldable && collapsed;
  const bodyId = `sidebar-cat-${name}`;
  return (
    <div className={className} data-cat={foldable ? name : undefined}>
      {foldable ? (
        <CategoryFoldToggle
          label={label}
          bodyId={bodyId}
          folded={folded}
          onToggle={() => onToggle(name)}
        />
      ) : (
        <p className="lg:folded:hidden px-2 pt-2 pb-1 text-xs font-semibold uppercase tracking-wider text-foreground-muted">
          {label}
        </p>
      )}
      <div
        id={bodyId}
        className={`sidebar-cat-body flex flex-col gap-0.5 ${folded ? "hidden!" : ""}`}
      >
        {links.map((link) => (
          <SidebarLink key={link.href} link={link} active={active} />
        ))}
      </div>
    </div>
  );
}

/** A sidebar category's heading that folds its links away (`panel/parts/sidebar.html`). */
function CategoryFoldToggle({
  label,
  bodyId,
  folded,
  onToggle,
}: {
  label: string;
  bodyId: string;
  folded: boolean;
  onToggle: () => void;
}) {
  return (
    <Press
      aria-controls={bodyId}
      aria-expanded={!folded}
      onClick={onToggle}
      className="lg:folded:hidden flex w-full items-center justify-between px-2 pt-2 pb-1 text-xs font-semibold uppercase tracking-wider text-foreground-muted hover:text-foreground active:scale-100!"
    >
      <span>{label}</span>
      <span
        className={`sidebar-cat-chevron transition-transform duration-150 ${folded ? "-rotate-90" : ""}`}
      >
        <Icon icon={chevronDownOutline} className="w-4 h-4" />
      </span>
    </Press>
  );
}

/** `#sidebarFoldBtn`: narrows the sidebar to its icons on a wide screen. */
function SidebarFoldButton({ label, onFold }: { label: string; onFold: () => void }) {
  return (
    <Press
      id="sidebarFoldBtn"
      title={label}
      aria-label={label}
      onClick={onFold}
      className="hidden lg:inline-flex items-center justify-center p-2 text-foreground-muted hover:text-foreground hover:bg-bg-secondary dark:hover:bg-bg-tertiary rounded-lg transition flex-shrink-0"
    >
      <SidebarGlyph className="size-5" />
    </Press>
  );
}

/** `#sidebarOverlay`: the dimmed page behind the phone's open sidebar; a press closes it. */
function SidebarOverlay({
  label,
  open,
  onClose,
}: {
  label: string;
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Press
      id="sidebarOverlay"
      aria-label={label}
      onClick={onClose}
      className={`transition-opacity duration-300 ease-in-out fixed inset-0 bg-neutral-950/50 z-40 lg:hidden w-full h-full cursor-default ${open ? "" : "hidden"}`}
    />
  );
}

/** The panel header's sidebar button on a phone. */
function NavOpenButton({ label, onOpen }: { label: string; onOpen: () => void }) {
  return (
    <Press
      aria-label={label}
      onClick={onOpen}
      className="lg:hidden p-2 -ml-2 text-foreground-secondary hover:text-foreground hover:bg-bg-tertiary rounded-lg flex-shrink-0"
    >
      <SidebarGlyph className="size-6" />
    </Press>
  );
}

/** Django's `panel/parts/sidebar-icon.html`. */
function SidebarGlyph({ className }: { className: string }) {
  return (
    <span className="block rotate-180">
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
        aria-hidden="true"
      >
        <path stroke="none" d="M0 0h24v24H0z" fill="none" />
        <path d="M4 6a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2l0 -12" />
        <path d="M15 4l0 16" />
      </svg>
    </span>
  );
}

function EventSelector({ chrome }: { chrome: SphereChrome }) {
  const { t } = useT();
  if (chrome.events.length === 0) return null;
  return (
    <div className="relative min-w-0 flex-1 lg:folded:hidden">
      <label htmlFor="eventSelector" className="sr-only">
        {t("Event")}
      </label>
      {/* tessera-lint: native — the platform's picker, as Django's sidebar draws it; ui-sdk's
          select draws its own listbox, and Tessera's Select carries the form field's look. */}
      <select
        id="eventSelector"
        className="w-full appearance-none text-ellipsis bg-bg-secondary border border-border text-foreground rounded-lg pl-3 pr-8 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary dark:bg-bg-tertiary"
        value={chrome.event?.slug ?? ""}
        onChange={(event) => router.visit(`/panel/event/${event.target.value}/`)}
      >
        {chrome.event === null && (
          <option value="" disabled>
            {t("Choose an event")}
          </option>
        )}
        {chrome.events.map((option) => (
          <option key={option.id} value={option.slug}>
            {option.name}
          </option>
        ))}
      </select>
      <svg
        className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-foreground-muted"
        viewBox="0 0 20 20"
        fill="currentColor"
        aria-hidden="true"
      >
        <path
          fillRule="evenodd"
          d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
          clipRule="evenodd"
        />
      </svg>
    </div>
  );
}

function eventCategories(
  slug: string,
  t: (msgid: string) => string,
  tc: (context: string, msgid: string) => string,
) {
  const base = `/panel/event/${slug}`;
  const groups: { name: Category; label: string; links: LinkSpec[] }[] = [
    {
      name: "program",
      label: t("Program"),
      links: [
        {
          href: `${base}/cfp/`,
          icon: rectangleStackOutline,
          label: t("Session configuration"),
          nav: "session-config",
        },
        {
          href: `${base}/proposals/`,
          icon: documentTextOutline,
          label: t("Proposals"),
          nav: "proposals",
        },
        {
          href: `${base}/facilitators/`,
          icon: userGroupOutline,
          label: t("Facilitators"),
          nav: "facilitators",
        },
        {
          href: `${base}/discounts/`,
          icon: receiptPercentOutline,
          label: t("Discounts"),
          nav: "discounts",
        },
        {
          href: `${base}/import/`,
          icon: arrowDownTrayOutline,
          label: t("Google Docs Import"),
          nav: "import",
        },
      ],
    },
    {
      name: "schedule",
      label: tc("Sidebar category", "Schedule"),
      links: [
        {
          href: `${base}/venues/`,
          icon: buildingOffice2Outline,
          label: t("Venues"),
          nav: "venues",
        },
        { href: `/event/${slug}/maps/`, icon: mapOutline, label: t("Maps"), newTab: true },
        { href: `${base}/tracks/`, icon: tagOutline, label: t("Tracks"), nav: "tracks" },
        {
          href: `${base}/timetable/`,
          icon: calendarDaysOutline,
          label: t("Schedule"),
          nav: "timetable",
        },
        {
          href: `${base}/export/`,
          icon: arrowUpTrayOutline,
          label: t("Konwencik export"),
          nav: "export",
        },
        {
          href: `/event/${slug}/print/`,
          icon: printerOutline,
          label: t("Print Materials"),
          newTab: true,
        },
      ],
    },
    {
      name: "live",
      label: tc("Sidebar category", "Live"),
      links: [
        { href: `${base}/errata/`, icon: megaphoneOutline, label: t("Errata"), nav: "errata" },
      ],
    },
    {
      name: "sales",
      label: tc("Sidebar category", "Sales"),
      links: [
        { href: `${base}/tickets/`, icon: ticketOutline, label: t("Tickets"), nav: "tickets" },
      ],
    },
    {
      name: "settings",
      label: t("Settings"),
      links: [
        {
          href: `${base}/settings/`,
          icon: cog6ToothOutline,
          label: t("Event Settings"),
          nav: "settings",
        },
        { href: `${base}/bans/`, icon: noSymbolOutline, label: t("Bans"), nav: "bans" },
      ],
    },
  ];
  return groups;
}

function Sidebar({
  chrome,
  active,
  open,
}: {
  chrome: SphereChrome;
  active: NavKey;
  open: boolean;
}) {
  const { t, tc } = useT();
  const [collapsed, setCollapsed] = useState<Category[]>([]);
  useEffect(() => {
    setCollapsed(CATEGORIES.filter((name) => readStorage(categoryKey(name)) === "1"));
  }, []);
  const toggle = (name: Category) => {
    const folding = !collapsed.includes(name);
    setCollapsed(folding ? [...collapsed, name] : collapsed.filter((known) => known !== name));
    document.documentElement.classList.toggle(`catc-${name}`, folding);
    writeStorage(categoryKey(name), folding ? "1" : "0");
  };
  const fold = () => {
    const folded = document.documentElement.toggleAttribute("data-folded");
    writeStorage(FOLD_KEY, folded ? "1" : "0");
  };
  const newEvent = t("New event");
  const iconOnly = chrome.events.length > 0;
  const sphereLinks: LinkSpec[] = [
    { href: "/multiverse/panel/team/", icon: keyOutline, label: t("Team"), nav: "team" },
    {
      href: "/multiverse/panel/guilds/",
      icon: identificationOutline,
      label: t("Guilds"),
      nav: "guilds",
    },
    ...(chrome.parleyModerates
      ? [
          {
            href: "/multiverse/panel/chats/",
            icon: shieldCheckOutline,
            label: t("Chat moderation"),
            nav: "chats" as const,
          },
        ]
      : []),
    {
      href: "/multiverse/panel/",
      icon: cog6ToothOutline,
      label: t("Sphere settings"),
      nav: "sphere-settings",
    },
    {
      href: "/multiverse/panel/billing/",
      icon: banknotesOutline,
      label: t("Plan & payouts"),
      nav: "billing",
    },
  ];
  return (
    <aside
      id="sidebar"
      className={`transition-transform duration-300 ease-in-out scrollbar-none w-64 lg:folded:w-16 overflow-x-hidden overflow-y-auto border-r border-border bg-bg-tertiary text-foreground dark:bg-bg-secondary flex-shrink-0 fixed inset-y-0 left-0 z-50 lg:translate-x-0 lg:sticky lg:inset-auto lg:top-0 lg:z-auto lg:max-h-screen ${open ? "" : "-translate-x-full"}`}
    >
      <div className="sticky top-0 z-10 flex items-center pt-4 justify-end gap-1 lg:folded:flex-col lg:folded:pt-2 lg:folded:justify-center bg-bg-tertiary p-2 dark:bg-bg-secondary">
        <EventSelector chrome={chrome} />
        <a
          href="/panel/events/new/"
          aria-current={active === "event-create" ? "page" : undefined}
          aria-label={iconOnly ? newEvent : undefined}
          title={newEvent}
          className={`inline-flex items-center p-2 shrink-0 rounded-lg transition text-foreground-muted hover:text-foreground hover:bg-bg-secondary dark:hover:bg-bg-tertiary aria-[current=page]:text-foreground aria-[current=page]:bg-bg-secondary dark:aria-[current=page]:bg-bg-tertiary ${iconOnly ? "justify-center" : "flex-1 gap-2 text-sm lg:folded:flex-none"}`}
        >
          <Icon icon={plusOutline} className="size-5" />
          {!iconOnly && <span className="lg:folded:hidden">{newEvent}</span>}
        </a>
        <SidebarFoldButton label={t("Toggle sidebar")} onFold={fold} />
      </div>
      <nav aria-label={t("Panel sections")} className="px-2 pb-2 gap-0.5 flex flex-col">
        {chrome.event !== null && (
          <>
            <SidebarLink
              link={{
                href: `/panel/event/${chrome.event.slug}/`,
                icon: homeOutline,
                label: t("Dashboard"),
                nav: "index",
              }}
              active={active}
            />
            {eventCategories(chrome.event.slug, t, tc).map((group) => (
              <SidebarCategory
                key={group.name}
                {...group}
                active={active}
                foldable
                collapsed={collapsed.includes(group.name)}
                onToggle={toggle}
              />
            ))}
          </>
        )}
        <SidebarCategory
          name="sphere"
          label={t("Sphere")}
          links={sphereLinks}
          active={active}
          foldable={chrome.event !== null}
          collapsed={collapsed.includes("sphere")}
          onToggle={toggle}
          className="not-first:mt-4 not-first:pt-2 not-first:border-t not-first:border-border"
        />
      </nav>
    </aside>
  );
}

/** Django's default `header_actions`: the event's dates and its call for proposals. */
function EventStatusStrip({ status }: { status: SphereChrome["eventStatus"] }) {
  const { t } = useT();
  return (
    <div className="hidden sm:flex items-center space-x-4 shrink-0">
      {status !== null && (
        <>
          <span className="text-sm text-foreground-muted hidden md:inline">
            {t("Event:")} <strong>{status.dates}</strong>
          </span>
          {status.proposalsOpen ? (
            <span className="px-3 py-1 bg-success-bg text-success-text text-sm rounded-full whitespace-nowrap">
              {t("Proposals Open")}
            </span>
          ) : (
            <span className="px-3 py-1 bg-bg-tertiary text-foreground-secondary text-sm rounded-full whitespace-nowrap">
              {t("Proposals Closed")}
            </span>
          )}
        </>
      )}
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
  assist,
  titleAdornment,
  parleyRoom,
  children,
}: {
  shell: ShellProps;
  chrome: SphereChrome;
  active: NavKey;
  title: string;
  subtitle: ReactNode;
  actions?: ReactNode;
  // Django's `header_assist` block: a hint shown before the header actions, which stay.
  assist?: ReactNode;
  // Django's `page_title_adornment` block: what sits beside the title, such as an info popover.
  titleAdornment?: ReactNode;
  // Django's `parley_room` block: the chat this page belongs to.
  parleyRoom?: string;
  children: ReactNode;
}) {
  const { t } = translator(shell.locale);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return undefined;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [open]);
  return (
    <Shell shell={shell} main={null} panel parleyRoom={parleyRoom}>
      <div className="flex flex-1">
        <SidebarOverlay label={t("Close navigation")} open={open} onClose={() => setOpen(false)} />
        <Sidebar chrome={chrome} active={active} open={open} />
        <main className="flex min-h-0 min-w-0 flex-1 flex-col [&_.tab-shell]:rounded-t-none [&_.tab-shell-bar]:pt-1.5 max-sm:[&_.tab-shell-bar]:px-1.5 max-sm:[&_.tab-shell-body]:px-1.5">
          <header className="btn-strip-compact bg-bg-secondary border-border border-b px-3 sm:px-4 py-2 sm:py-3 sticky top-0 z-10">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <NavOpenButton label={t("Open navigation")} onOpen={() => setOpen(true)} />
              <div className="min-w-0 grow basis-48">
                <div className="flex items-center gap-2 min-w-0">
                  <h2 className="text-[1.0625rem]/tight sm:text-xl font-bold text-foreground line-clamp-2 wrap-anywhere">
                    {title}
                  </h2>
                  {titleAdornment}
                </div>
                <p className="mt-1 text-foreground-muted text-sm lg:text-base text-box-trim-start text-pretty">
                  {subtitle}
                </p>
              </div>
              {assist}
              {actions ?? <EventStatusStrip status={chrome.eventStatus} />}
            </div>
          </header>
          <FlashRegion />
          <div className="relative z-0 flex min-h-0 flex-1 flex-col [&>.tab-shell]:rounded-none [&>.tab-shell]:border-0">
            {children}
          </div>
        </main>
      </div>
    </Shell>
  );
}

/**
 * Django's `{% tab_shell %}` of a panel page: Tessera's `TabShell` with a `Tabs` strip of link
 * tabs over the page body. `PanelLayout`'s `<main>` takes off the shell's rounded top, as
 * `panel/base.html` does.
 */
export function TabShell({
  tabs,
  label,
  children,
}: {
  tabs: { key: string; href: string; label: string; active: boolean }[];
  // Django's `{% tabs aria_label=... %}`: what the strip of tabs is called.
  label?: string;
  children: ReactNode;
}) {
  return (
    <Shelled
      tabs={
        <Tabs label={label}>
          {tabs.map((tab) => (
            <Tab key={tab.key} tabKey={tab.key} href={tab.href} active={tab.active}>
              {tab.label}
            </Tab>
          ))}
        </Tabs>
      }
    >
      {children}
    </Shelled>
  );
}

/** Django's `panel/_event_settings_tabs.html`. */
export function settingsTabs(slug: string, active: string, t: (msgid: string) => string) {
  const base = `/panel/event/${slug}/settings`;
  return [
    ["general", `${base}/`, t("General")],
    ["proposals", `${base}/proposals/`, t("Call for proposals")],
    ["availability", `${base}/availability/`, t("Availability windows")],
    ["enrollment", `${base}/enrollment/`, t("Enrollment")],
    ["discounts", `${base}/discounts/`, t("Discounts")],
    ["display", `${base}/display/`, t("Display")],
    ["integrations", `${base}/integrations/`, t("Integrations")],
    ["mcp", `${base}/mcp/`, t("MCP access")],
  ].map(([key, href, label]) => ({ key, href, label, active: key === active }));
}

/** Django's `sphere/panel/_sphere_tabs_nav.html`. */
export function sphereTabs(active: string, t: (msgid: string) => string) {
  return [
    ["general", "/multiverse/panel/", t("General")],
    ["announcements", "/multiverse/panel/announcements/", t("Organization announcements")],
    ["connections", "/multiverse/panel/connections/", t("Import connections")],
  ].map(([key, href, label]) => ({ key, href, label, active: key === active }));
}

/** Django's `panel/_cfp_tabs.html`: the session configuration's three lists. */
export function cfpTabs(slug: string, active: string, t: (msgid: string) => string) {
  const base = `/panel/event/${slug}/cfp`;
  return [
    ["types", `${base}/`, t("Categories")],
    ["host", `${base}/personal-data/`, t("Personal data fields")],
    ["session", `${base}/session-fields/`, t("Session fields")],
  ].map(([key, href, label]) => ({ key, href, label, active: key === active }));
}
