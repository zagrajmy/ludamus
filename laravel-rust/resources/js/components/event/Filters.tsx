import { type KeyboardEvent, type ReactNode, type RefObject, useLayoutEffect, useRef } from "react";

import type { TagField } from "./schedule";

import { useT } from "../../i18n";
import { Icon } from "../Icon";
import {
  adjustmentsHorizontalMini,
  listBulletMini,
  magnifyingGlassMini,
  tableCellsMini,
  xMarkMini,
} from "../icons";
import { Combobox } from "./Combobox";
import {
  type Choices,
  chipsOf,
  emptyFilters,
  type Filters,
  type Option,
  STATUSES,
} from "./filtering";

export type View = "list" | "rooms";

const LABEL = "text-xs font-bold uppercase tracking-widest text-foreground-muted";
const CONTROL =
  "w-full px-3 py-2 text-base sm:text-sm rounded-lg border border-border bg-bg-secondary text-foreground filter-input transition-[border-color,box-shadow] duration-150";
const FLAG =
  "inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-bg-tertiary text-sm font-medium text-foreground whitespace-nowrap cursor-pointer select-none transition-colors duration-150 hover:bg-border has-checked:bg-primary-light has-checked:text-primary";
const CHECKBOX =
  "w-4 h-4 rounded border border-border accent-primary shrink-0 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:ring-offset-2";
const TAB =
  "flex items-center gap-1.5 rounded-xl px-3 py-1.5 sm:py-2 text-sm font-semibold whitespace-nowrap text-foreground-muted transition-colors hover:text-foreground aria-selected:bg-bg-secondary aria-selected:text-foreground aria-selected:shadow-sm";
const ICON_BUTTON =
  "inline-flex items-center justify-center shrink-0 rounded-lg cursor-pointer text-foreground-muted bg-transparent border border-transparent transition-[color,background-color,opacity] duration-150 hover:text-foreground hover:bg-bg-tertiary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary p-2";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled], [type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const focusableIn = (panel: HTMLElement) =>
  [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((item) => item.offsetParent !== null);

/** Django's sheet breakpoint: below it the panel is a modal dialog. */
const SHEET_QUERY = "(max-width: 30rem)";

function Field({
  id,
  label,
  groupId,
  hidden = false,
  grow = true,
  children,
}: {
  id: string;
  label: string;
  groupId?: string;
  hidden?: boolean;
  grow?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      id={groupId}
      className={`flex flex-col gap-1.5${grow ? " grow" : ""}${hidden ? " hidden" : ""}`}
    >
      <label className={LABEL} htmlFor={id} id={`${id.replace(/-input$/, "")}-label`}>
        {label}
      </label>
      {children}
    </div>
  );
}

function Select({
  id,
  value,
  allLabel,
  options,
  onChange,
  className = "",
}: {
  id: string;
  value: string;
  allLabel: string;
  options: Option[];
  onChange: (value: string) => void;
  className?: string;
}) {
  return (
    <select
      id={id}
      className={`${CONTROL}${className}`}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value="">{allLabel}</option>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

function Flag({
  id,
  label,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className={FLAG}>
      <input
        type="checkbox"
        id={id}
        className={CHECKBOX}
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>{label}</span>
    </label>
  );
}

function useStatusLabels() {
  const { t } = useT();
  const labels: Record<(typeof STATUSES)[number], string> = {
    available: t("Available spots"),
    full: t("Full"),
    "in-progress": t("In progress"),
    unavailable: t("Enrollment unavailable"),
    ended: t("Ended"),
    "my-enrolled": t("Your enrollments"),
    "my-waiting": t("Your waiting list"),
    "my-bookmarked": t("Bookmarked"),
  };
  return labels;
}

function PanelBody({
  filters,
  setFilters,
  choices,
  tagFields,
  hasEnrollableSessions,
  bookmarkable,
}: {
  filters: Filters;
  setFilters: (update: (filters: Filters) => Filters) => void;
  choices: Choices;
  tagFields: TagField[];
  hasEnrollableSessions: boolean;
  bookmarkable: boolean;
}) {
  const { t, tc } = useT();
  const set = (patch: Partial<Filters>) => setFilters((current) => ({ ...current, ...patch }));
  const statusLabels = useStatusLabels();
  const statuses = STATUSES.filter((value) => bookmarkable || value !== "my-bookmarked").map(
    (value) => ({ value, label: statusLabels[value] }),
  );
  const showDays = choices.days.length > 1;
  const showHours = choices.hours.length > 1;
  return (
    <div className="filter-panel-body flex flex-wrap gap-3 grow pt-3.5 max-[30rem]:flex-auto max-[30rem]:min-h-0 max-[30rem]:overflow-y-auto max-[30rem]:overscroll-contain max-[30rem]:px-6 max-[30rem]:py-4">
      <div className="w-full flex flex-wrap gap-2">
        {hasEnrollableSessions && (
          <Flag
            id="enrollment-filter"
            label={t("Only with enrollment")}
            checked={filters.enrollment}
            onChange={(enrollment) => set({ enrollment })}
          />
        )}
        <Flag
          id="hide-ended-filter"
          label={t("Hide ended")}
          checked={filters.hideEnded}
          onChange={(hideEnded) => set({ hideEnded })}
        />
      </div>
      <Field id="status-filter" label={t("Status")} grow={false}>
        <Select
          id="status-filter"
          value={filters.status}
          allLabel={t("All statuses")}
          options={statuses}
          onChange={(status) => set({ status })}
        />
      </Field>
      <Field
        id="space-filter-input"
        groupId="space-filter-group"
        label={t("Location")}
        hidden={choices.roomCount <= 1}
        grow={false}
      >
        <Combobox
          id="space-filter"
          labelId="space-filter-label"
          options={choices.spaces}
          values={filters.space}
          onChange={(space) => set({ space })}
          placeholder={t("Search locations…")}
        />
      </Field>
      <div className="flex gap-3">
        <Field id="age-filter" label={t("Participant age")}>
          <input
            type="number"
            id="age-filter"
            name="age"
            min={0}
            max={99}
            className={CONTROL}
            value={filters.age}
            onChange={(event) => set({ age: event.target.value })}
          />
        </Field>
        <Field
          id="min-age-filter"
          groupId="min-age-filter-group"
          label={t("Age from")}
          hidden={choices.ageCount <= 1}
        >
          <Select
            id="min-age-filter"
            value={filters.ageMin}
            allLabel={t("Any age")}
            options={choices.ages}
            onChange={(ageMin) => set({ ageMin })}
          />
        </Field>
      </div>
      <div
        id="day-hour-filter-group"
        className={`flex gap-3 grow${showDays || showHours ? "" : " hidden"}`}
      >
        <Field id="day-filter" groupId="day-filter-group" label={t("Day")} hidden={!showDays}>
          <Select
            id="day-filter"
            value={filters.day}
            allLabel={t("All days")}
            options={choices.days}
            onChange={(day) => set({ day })}
          />
        </Field>
        <Field id="hour-filter" groupId="hour-filter-group" label={t("Hour")} hidden={!showHours}>
          <Select
            id="hour-filter"
            value={filters.hour}
            allLabel={t("All hours")}
            options={choices.hours}
            onChange={(hour) => set({ hour })}
          />
        </Field>
      </div>
      {choices.tracks.length > 0 && (
        <Field id="tag-filter-__track-input" label={t("Track")}>
          <Combobox
            id="tag-filter-__track"
            labelId="tag-filter-__track-label"
            options={choices.tracks}
            values={filters.track}
            onChange={(track) => set({ track })}
            placeholder={t("Search tracks…")}
          />
        </Field>
      )}
      {choices.categories.length > 0 && (
        <Field id="tag-filter-__category-input" label={tc("participant filter", "Category")}>
          <Combobox
            id="tag-filter-__category"
            labelId="tag-filter-__category-label"
            options={choices.categories}
            values={filters.category}
            onChange={(category) => set({ category })}
            placeholder={tc("participant filter", "Search categories…")}
          />
        </Field>
      )}
      <div id="tag-filters" className="contents">
        {tagFields.map((field) => (
          <Field key={field.slug} id={`tag-filter-${field.slug}`} label={field.name}>
            <Select
              id={`tag-filter-${field.slug}`}
              className=" tag-filter"
              value={filters.tags[field.slug] ?? ""}
              allLabel={`${t("All")} ${field.name}`}
              options={choices.tags[field.slug] ?? []}
              onChange={(value) =>
                setFilters((current) => ({
                  ...current,
                  tags: { ...current.tags, [field.slug]: value },
                }))
              }
            />
          </Field>
        ))}
      </div>
      <Field
        id="host-filter-input"
        groupId="host-filter-group"
        label={t("Host")}
        hidden={choices.hosts.length <= 1}
      >
        <Combobox
          id="host-filter"
          labelId="host-filter-label"
          options={choices.hosts}
          values={filters.host}
          onChange={(host) => set({ host })}
          placeholder={t("Search hosts…")}
          emptyText={t("No host matches your search.")}
          toggleLabel={t("Show hosts")}
        />
      </Field>
    </div>
  );
}

function ChipsBar({
  filters,
  setFilters,
  choices,
}: {
  filters: Filters;
  setFilters: (update: (filters: Filters) => Filters) => void;
  choices: Choices;
}) {
  const { t } = useT();
  const statusLabels = useStatusLabels();
  const chips = chipsOf(filters, choices, {
    enrollment: t("Only with enrollment"),
    hideEnded: t("Hide ended"),
    age: `${t("Participant age")}:`,
    status: (value) => statusLabels[value as (typeof STATUSES)[number]] ?? value,
  });
  const removeLabel = t("Remove filter");
  return (
    <div
      id="active-filter-chips"
      className={`filter-chips-bar${chips.length > 0 ? " has-chips" : ""}`}
    >
      <div className="overflow-hidden">
        <div className="filter-chips-bar-inner" data-filter-chips-inner="">
          {chips.map((chip) => (
            <span key={chip.key} className="filter-chip">
              {chip.label}
              <button
                type="button"
                aria-label={`${removeLabel}: ${chip.label}`}
                onClick={() => setFilters(chip.clear)}
              >
                ×
              </button>
            </span>
          ))}
          {chips.length > 0 && (
            <button
              type="button"
              className="filter-chips-clear"
              onClick={() => setFilters(() => ({ ...emptyFilters }))}
            >
              {t("Clear all")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function ViewTabs({
  view,
  slug,
  onView,
}: {
  view: View;
  slug: string;
  onView: (view: View) => void;
}) {
  const { t } = useT();
  const tabs: { key: View; href: string; label: string; icon: typeof listBulletMini }[] = [
    { key: "list", href: `/event/${slug}/`, label: t("List"), icon: listBulletMini },
    { key: "rooms", href: `/event/${slug}/?view=rooms`, label: t("Rooms"), icon: tableCellsMini },
  ];
  return (
    <div className="flex">
      <nav
        className="inline-flex items-stretch gap-0.5 rounded-2xl border border-border bg-bg-tertiary p-1"
        role="tablist"
        aria-label={t("Schedule view")}
      >
        {tabs.map((tab) => (
          <a
            key={tab.key}
            className={TAB}
            role="tab"
            href={tab.href}
            aria-selected={view === tab.key}
            onClick={(event) => {
              event.preventDefault();
              onView(tab.key);
            }}
          >
            <Icon icon={tab.icon} className="size-4" />
            <span className="sr-only sm:not-sr-only">{tab.label}</span>
          </a>
        ))}
      </nav>
    </div>
  );
}

const isSheet = () => globalThis.matchMedia?.(SHEET_QUERY).matches === true;

/** Django's filter panel: a dropdown at most widths, a modal sheet on a phone. */
function usePanel(
  open: boolean,
  setOpen: (open: boolean) => void,
  toggle: RefObject<HTMLButtonElement | null>,
  panel: RefObject<HTMLDivElement | null>,
  wrapper: RefObject<HTMLDivElement | null>,
) {
  const sizeToViewport = () => {
    const element = panel.current;
    const trigger = toggle.current;
    if (!element || !trigger || isSheet()) {
      return;
    }
    const viewport = globalThis.visualViewport;
    const bottom = viewport ? viewport.offsetTop + viewport.height : globalThis.innerHeight;
    const room = Math.max(0, bottom - trigger.getBoundingClientRect().bottom - 4 - 16);
    element.style.setProperty("--filter-panel-room", `${room}px`);
  };

  const syncSemantics = () => {
    const element = panel.current;
    if (!element) {
      return;
    }
    const modal = open && isSheet();
    if (modal) {
      element.setAttribute("role", "dialog");
      element.setAttribute("aria-modal", "true");
      element.setAttribute("aria-labelledby", "filter-sheet-title");
    } else {
      element.removeAttribute("role");
      element.removeAttribute("aria-modal");
      element.removeAttribute("aria-labelledby");
    }
  };

  useLayoutEffect(() => {
    syncSemantics();
    if (!open) {
      return;
    }
    sizeToViewport();
    if (isSheet() && panel.current) {
      focusableIn(panel.current).at(0)?.focus();
    }
    const sheet = globalThis.matchMedia?.(SHEET_QUERY);
    const resize = () => requestAnimationFrame(sizeToViewport);
    const closeOutside = (event: Event) => {
      if (event.target instanceof Node && !wrapper.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== "Escape") {
        return;
      }
      setOpen(false);
      toggle.current?.focus();
    };
    sheet?.addEventListener("change", syncSemantics);
    globalThis.addEventListener("resize", resize, { capture: true, passive: true });
    globalThis.addEventListener("scroll", resize, { capture: true, passive: true });
    document.addEventListener("click", closeOutside);
    document.addEventListener("focusin", closeOutside);
    document.addEventListener("keydown", escape);
    return () => {
      sheet?.removeEventListener("change", syncSemantics);
      globalThis.removeEventListener("resize", resize, { capture: true });
      globalThis.removeEventListener("scroll", resize, { capture: true });
      document.removeEventListener("click", closeOutside);
      document.removeEventListener("focusin", closeOutside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  const holdTab = (event: KeyboardEvent<HTMLDivElement>) => {
    const element = panel.current;
    if (
      !element ||
      event.key !== "Tab" ||
      event.defaultPrevented ||
      element.getAttribute("aria-modal") !== "true"
    ) {
      return;
    }
    const items = focusableIn(element);
    const [edge, wrapTo] = event.shiftKey
      ? [items.at(0), items.at(-1)]
      : [items.at(-1), items.at(0)];
    if (wrapTo && document.activeElement === edge) {
      event.preventDefault();
      wrapTo.focus();
    }
  };

  const closeAndReturn = () => {
    setOpen(false);
    toggle.current?.focus();
  };

  return { holdTab, closeAndReturn };
}

/** The search box, the Filters toggle and its panel, the view tabs and the active-filter chips. */
export function ScheduleControls({
  filters,
  setFilters,
  open,
  setOpen,
  choices,
  tagFields,
  hasEnrollableSessions,
  bookmarkable,
  view,
  onView,
  slug,
}: {
  filters: Filters;
  setFilters: (update: (filters: Filters) => Filters) => void;
  open: boolean;
  setOpen: (open: boolean) => void;
  choices: Choices;
  tagFields: TagField[];
  hasEnrollableSessions: boolean;
  bookmarkable: boolean;
  view: View | null;
  onView: (view: View) => void;
  slug: string;
}) {
  const { t } = useT();
  const toggle = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const wrapper = useRef<HTMLDivElement>(null);
  const { holdTab, closeAndReturn } = usePanel(open, setOpen, toggle, panel, wrapper);
  const chipCount = chipsOf(filters, choices, {
    enrollment: "",
    hideEnded: "",
    age: "",
    status: String,
  }).length;
  return (
    <div className="mb-3 print:hidden">
      <div className="flex gap-1 sm:gap-2 items-stretch">
        <div className="relative flex-1">
          <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-foreground-muted">
            <Icon icon={magnifyingGlassMini} className="size-5" />
          </span>
          <input
            type="text"
            className="filter-input w-full pl-11 pr-4 py-2.5 sm:py-3 rounded-2xl border border-border text-sm font-medium bg-bg-secondary text-foreground placeholder:text-foreground-muted placeholder:font-normal transition-[border-color,box-shadow] duration-150"
            id="session-filter"
            placeholder={t("Search by name or text...")}
            aria-label={t("Search by name or text...")}
            autoComplete="off"
            value={filters.q}
            onChange={(event) => {
              const q = event.target.value;
              setFilters((current) => ({ ...current, q }));
            }}
          />
        </div>
        <div ref={wrapper} className="filters-popover-wrapper relative overflow-visible">
          <button
            ref={toggle}
            type="button"
            id="filter-toggle"
            className="filter-toggle filter-toggle-anchor inline-flex h-full items-center gap-2 p-2.5 sm:p-3 rounded-2xl text-sm font-semibold border border-border whitespace-nowrap cursor-pointer bg-bg-secondary text-foreground-muted transition-[color,background-color,border-color,box-shadow] duration-150"
            aria-expanded={open}
            aria-controls="filter-panel"
            aria-label={t("Filters")}
            onClick={() => setOpen(!open)}
          >
            <span className="hidden sm:inline">{t("Filters")}</span>
            <Icon icon={adjustmentsHorizontalMini} className="w-5 h-5" />
            <span
              id="active-filter-count"
              className={`filter-badge${chipCount > 0 ? " is-visible" : ""} hidden min-w-5 h-5 px-1.5 rounded-full text-[0.6875rem] font-bold leading-5 text-center bg-primary text-white`}
            >
              {chipCount > 0 ? chipCount : ""}
            </span>
          </button>
          <div
            ref={panel}
            id="filter-panel"
            className={`filter-panel${open ? " is-open" : ""}`}
            onKeyDown={holdTab}
          >
            <div className="filter-sheet-header items-center justify-between gap-3 px-6 py-4 border-b border-border">
              <h2 id="filter-sheet-title" className={LABEL}>
                {t("Filters")}
              </h2>
              <button
                type="button"
                id="filter-close"
                className={ICON_BUTTON}
                aria-label={t("Close filters")}
                onClick={closeAndReturn}
              >
                <Icon icon={xMarkMini} className="size-5" />
              </button>
            </div>
            <PanelBody
              filters={filters}
              setFilters={setFilters}
              choices={choices}
              tagFields={tagFields}
              hasEnrollableSessions={hasEnrollableSessions}
              bookmarkable={bookmarkable}
            />
            <div className="filter-sheet-footer px-6 py-4 border-t border-border">
              <button
                type="button"
                id="filter-apply"
                className="btn btn-primary px-4 py-2 text-sm max-md:w-full"
                onClick={closeAndReturn}
              >
                <span className="btn-label">{t("Apply filters")}</span>
              </button>
            </div>
          </div>
          <div className="filter-sheet-backdrop" data-filter-backdrop="" onClick={closeAndReturn} />
        </div>
        {view !== null && <ViewTabs view={view} slug={slug} onView={onView} />}
      </div>
      <ChipsBar filters={filters} setFilters={setFilters} choices={choices} />
    </div>
  );
}
