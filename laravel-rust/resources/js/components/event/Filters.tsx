import { type ReactNode, useMemo } from "react";

import { useT } from "../../i18n";
import { Icon } from "../Icon";
import {
  adjustmentsHorizontalMini,
  listBulletMini,
  magnifyingGlassMini,
  tableCellsMini,
  xMarkMini,
} from "../icons";
import {
  activeFilterCount,
  compareRooms,
  type Day,
  emptyFilters,
  type Filters,
  type Session,
  type TagField,
} from "./schedule";

export type View = "list" | "rooms";

const LABEL = "text-xs font-bold uppercase tracking-widest text-foreground-muted";
const CONTROL =
  "w-full px-3 py-2 text-base sm:text-sm rounded-lg border border-border bg-bg-secondary text-foreground filter-input transition-[border-color,box-shadow] duration-150";
const FLAG =
  "inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-bg-tertiary text-sm font-medium text-foreground whitespace-nowrap cursor-pointer select-none transition-colors duration-150 hover:bg-border has-checked:bg-primary-light has-checked:text-primary";
const TAB =
  "flex items-center gap-1.5 rounded-xl px-3 py-1.5 sm:py-2 text-sm font-semibold whitespace-nowrap text-foreground-muted transition-colors hover:text-foreground aria-selected:bg-bg-secondary aria-selected:text-foreground aria-selected:shadow-sm";

type Option = { value: string; label: string };

type Choices = {
  spaces: Option[];
  ages: Option[];
  hours: Option[];
  tracks: string[];
  categories: string[];
  hosts: string[];
};

const unique = (values: string[]) =>
  [...new Set(values.filter((value) => value !== ""))].sort((left, right) =>
    left.localeCompare(right),
  );

/** The options Django's session-filters.ts reads off the rendered cards, read off the data. */
function choicesOf(sessions: Session[], days: Day[]): Choices {
  const spaces: Option[] = [];
  const seen = new Set<string>();
  for (const session of [...sessions].sort(compareRooms)) {
    const venue = `venue:${session.venueId}`;
    if (session.venueId !== 0 && !seen.has(venue)) {
      seen.add(venue);
      spaces.push({ value: venue, label: session.venueName });
    }
    const room = String(session.spaceId);
    if (session.spaceId !== 0 && !seen.has(room)) {
      seen.add(room);
      spaces.push({ value: room, label: session.room });
    }
  }
  const ages = [...new Set(sessions.map((session) => session.minAge).filter((age) => age > 0))]
    .sort((left, right) => left - right)
    .map((age) => ({ value: String(age), label: `${age}+` }));
  const hours = [
    ...new Set(sessions.flatMap((session) => session.tiles.map((tile) => tile.hourLabel))),
  ]
    .sort()
    .map((hour) => ({ value: hour, label: hour }));
  return {
    spaces,
    ages,
    hours: days.length > 0 ? hours : [],
    tracks: unique(sessions.flatMap((session) => session.tracks)),
    categories: unique(sessions.map((session) => session.category)),
    hosts: unique(sessions.map((session) => session.host)),
  };
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 grow">
      <label className={LABEL} htmlFor={id}>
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
}: {
  id: string;
  value: string;
  allLabel: string;
  options: Option[];
  onChange: (value: string) => void;
}) {
  return (
    <select
      id={id}
      className={CONTROL}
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

const asOptions = (values: string[]) => values.map((value) => ({ value, label: value }));

function Panel({
  filters,
  setFilters,
  choices,
  days,
  tagFields,
  hasEnrollableSessions,
  onClose,
}: {
  filters: Filters;
  setFilters: (filters: Filters) => void;
  choices: Choices;
  days: Day[];
  tagFields: TagField[];
  hasEnrollableSessions: boolean;
  onClose: () => void;
}) {
  const { t, tc } = useT();
  const set = (patch: Partial<Filters>) => setFilters({ ...filters, ...patch });
  const statuses: Option[] = [
    { value: "available", label: t("Available spots") },
    { value: "full", label: t("Full") },
    { value: "in-progress", label: t("In progress") },
    { value: "unavailable", label: t("Enrollment unavailable") },
    { value: "ended", label: t("Ended") },
    { value: "my-enrolled", label: t("Your enrollments") },
    { value: "my-waiting", label: t("Your waiting list") },
  ];
  return (
    <div
      id="filter-panel"
      className="filter-panel is-open"
      role="region"
      aria-labelledby="filter-sheet-title"
    >
      <div className="filter-sheet-header items-center justify-between gap-3 px-6 py-4 border-b border-border">
        <h2 id="filter-sheet-title" className={LABEL}>
          {t("Filters")}
        </h2>
        <button
          type="button"
          className="inline-flex items-center justify-center shrink-0 rounded-lg cursor-pointer text-foreground-muted bg-transparent border border-transparent transition-[color,background-color,opacity] duration-150 hover:text-foreground hover:bg-bg-tertiary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary p-2"
          aria-label={t("Close filters")}
          onClick={onClose}
        >
          <Icon icon={xMarkMini} className="size-5" />
        </button>
      </div>
      <div className="filter-panel-body flex flex-wrap gap-3 grow pt-3.5 max-[30rem]:flex-auto max-[30rem]:min-h-0 max-[30rem]:overflow-y-auto max-[30rem]:overscroll-contain max-[30rem]:px-6 max-[30rem]:py-4">
        <div className="w-full flex flex-wrap gap-2">
          {hasEnrollableSessions && (
            <label className={FLAG}>
              <input
                type="checkbox"
                className="w-4 h-4 rounded border border-border accent-primary shrink-0 cursor-pointer"
                checked={filters.enrollment}
                onChange={(event) => set({ enrollment: event.target.checked })}
              />
              <span>{t("Only with enrollment")}</span>
            </label>
          )}
          <label className={FLAG}>
            <input
              type="checkbox"
              className="w-4 h-4 rounded border border-border accent-primary shrink-0 cursor-pointer"
              checked={filters.hideEnded}
              onChange={(event) => set({ hideEnded: event.target.checked })}
            />
            <span>{t("Hide ended")}</span>
          </label>
        </div>
        <Field id="status-filter" label={t("Status")}>
          <Select
            id="status-filter"
            value={filters.status}
            allLabel={t("All statuses")}
            options={statuses}
            onChange={(status) => set({ status })}
          />
        </Field>
        {choices.spaces.length > 0 && (
          <Field id="space-filter" label={t("Location")}>
            <Select
              id="space-filter"
              value={filters.space}
              allLabel={t("all rooms")}
              options={choices.spaces}
              onChange={(space) => set({ space })}
            />
          </Field>
        )}
        <div className="flex gap-3">
          <Field id="age-filter" label={t("Participant age")}>
            <input
              type="number"
              id="age-filter"
              min={0}
              max={99}
              className={CONTROL}
              value={filters.age}
              onChange={(event) => set({ age: event.target.value })}
            />
          </Field>
          {choices.ages.length > 0 && (
            <Field id="min-age-filter" label={t("Age from")}>
              <Select
                id="min-age-filter"
                value={filters.ageMin}
                allLabel={t("Any age")}
                options={choices.ages}
                onChange={(ageMin) => set({ ageMin })}
              />
            </Field>
          )}
        </div>
        {(days.length > 1 || choices.hours.length > 1) && (
          <div className="flex gap-3 grow">
            {days.length > 1 && (
              <Field id="day-filter" label={t("Day")}>
                <Select
                  id="day-filter"
                  value={filters.day}
                  allLabel={t("All days")}
                  options={days.map((day) => ({ value: day.key, label: day.label }))}
                  onChange={(day) => set({ day })}
                />
              </Field>
            )}
            {choices.hours.length > 1 && (
              <Field id="hour-filter" label={t("Hour")}>
                <Select
                  id="hour-filter"
                  value={filters.hour}
                  allLabel={t("All hours")}
                  options={choices.hours}
                  onChange={(hour) => set({ hour })}
                />
              </Field>
            )}
          </div>
        )}
        {choices.tracks.length > 1 && (
          <Field id="tag-filter-__track" label={t("Track")}>
            <Select
              id="tag-filter-__track"
              value={filters.track}
              allLabel={t("All tracks")}
              options={asOptions(choices.tracks)}
              onChange={(track) => set({ track })}
            />
          </Field>
        )}
        {choices.categories.length > 1 && (
          <Field id="tag-filter-__category" label={tc("participant filter", "Category")}>
            <Select
              id="tag-filter-__category"
              value={filters.category}
              allLabel={t("All categories")}
              options={asOptions(choices.categories)}
              onChange={(category) => set({ category })}
            />
          </Field>
        )}
        {tagFields.map((field) => (
          <Field key={field.slug} id={`tag-filter-${field.slug}`} label={field.name}>
            <Select
              id={`tag-filter-${field.slug}`}
              value={filters.tags[field.slug] ?? ""}
              allLabel={`${t("All")} ${field.name}`}
              options={asOptions(field.options)}
              onChange={(value) => set({ tags: { ...filters.tags, [field.slug]: value } })}
            />
          </Field>
        ))}
        {choices.hosts.length > 1 && (
          <Field id="host-filter" label={t("Host")}>
            <Select
              id="host-filter"
              value={filters.host}
              allLabel={t("Host")}
              options={asOptions(choices.hosts)}
              onChange={(host) => set({ host })}
            />
          </Field>
        )}
      </div>
      <div className="filter-sheet-footer px-6 py-4 border-t border-border">
        <button
          type="button"
          className="btn btn-primary px-4 py-2 text-sm max-md:w-full"
          onClick={onClose}
        >
          <span className="btn-label">{t("Apply filters")}</span>
        </button>
      </div>
    </div>
  );
}

type Chip = { key: string; label: string; clear: Partial<Filters> };

function chipsOf(
  filters: Filters,
  choices: Choices,
  days: Day[],
  t: (msgid: string) => string,
): Chip[] {
  const named = (options: Option[], value: string) =>
    options.find((option) => option.value === value)?.label ?? value;
  const chips: (Chip | false)[] = [
    filters.enrollment && {
      key: "enrollment",
      label: t("Only with enrollment"),
      clear: { enrollment: false },
    },
    filters.hideEnded && { key: "hide-ended", label: t("Hide ended"), clear: { hideEnded: false } },
    filters.status !== "" && { key: "status", label: filters.status, clear: { status: "" } },
    filters.space !== "" && {
      key: "space",
      label: named(choices.spaces, filters.space),
      clear: { space: "" },
    },
    filters.age !== "" && {
      key: "age",
      label: `${t("Participant age:")} ${filters.age}`,
      clear: { age: "" },
    },
    filters.ageMin !== "" && { key: "age-min", label: `${filters.ageMin}+`, clear: { ageMin: "" } },
    filters.day !== "" && {
      key: "day",
      label: named(
        days.map((day) => ({ value: day.key, label: day.label })),
        filters.day,
      ),
      clear: { day: "" },
    },
    filters.hour !== "" && { key: "hour", label: filters.hour, clear: { hour: "" } },
    filters.track !== "" && { key: "track", label: filters.track, clear: { track: "" } },
    filters.category !== "" && {
      key: "category",
      label: filters.category,
      clear: { category: "" },
    },
    filters.host !== "" && { key: "host", label: filters.host, clear: { host: "" } },
  ];
  const tagChips = Object.entries(filters.tags)
    .filter(([, value]) => value !== "")
    .map(([slug, value]) => {
      const rest = Object.fromEntries(
        Object.entries(filters.tags).filter(([other]) => other !== slug),
      );
      return { key: `tag-${slug}`, label: value, clear: { tags: rest } };
    });
  return [...chips.filter((chip): chip is Chip => chip !== false), ...tagChips];
}

function ChipsBar({
  chips,
  filters,
  setFilters,
}: {
  chips: Chip[];
  filters: Filters;
  setFilters: (filters: Filters) => void;
}) {
  const { t } = useT();
  if (chips.length === 0) {
    return null;
  }
  return (
    <div className="filter-chips-bar">
      <div className="flex flex-wrap items-center gap-2 pt-3">
        {chips.map((chip) => (
          <button
            key={chip.key}
            type="button"
            className="inline-flex items-center gap-1 rounded-full bg-primary-light px-3 py-1 text-sm font-medium text-primary cursor-pointer"
            onClick={() => setFilters({ ...filters, ...chip.clear })}
          >
            {chip.label}
            <Icon icon={xMarkMini} className="size-4" />
            <span className="sr-only">{t("Remove filter")}</span>
          </button>
        ))}
        <button
          type="button"
          className="text-sm font-semibold text-primary cursor-pointer"
          onClick={() => setFilters({ ...emptyFilters, q: filters.q })}
        >
          {t("Clear all")}
        </button>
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

/** The search box, the Filters toggle and its panel, the view tabs and the active-filter chips. */
export function ScheduleControls({
  filters,
  setFilters,
  open,
  setOpen,
  sessions,
  days,
  tagFields,
  hasEnrollableSessions,
  view,
  onView,
  slug,
}: {
  filters: Filters;
  setFilters: (filters: Filters) => void;
  open: boolean;
  setOpen: (open: boolean) => void;
  sessions: Session[];
  days: Day[];
  tagFields: TagField[];
  hasEnrollableSessions: boolean;
  view: View | null;
  onView: (view: View) => void;
  slug: string;
}) {
  const { t } = useT();
  const choices = useMemo(() => choicesOf(sessions, days), [sessions, days]);
  const count = activeFilterCount(filters);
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
            onChange={(event) => setFilters({ ...filters, q: event.target.value })}
          />
        </div>
        <div className="filters-popover-wrapper relative overflow-visible">
          <button
            type="button"
            className="filter-toggle filter-toggle-anchor inline-flex h-full items-center gap-2 p-2.5 sm:p-3 rounded-2xl text-sm font-semibold border border-border whitespace-nowrap cursor-pointer bg-bg-secondary text-foreground-muted transition-[color,background-color,border-color,box-shadow] duration-150"
            aria-expanded={open}
            aria-controls="filter-panel"
            aria-label={t("Filters")}
            onClick={() => setOpen(!open)}
          >
            <span className="hidden sm:inline">{t("Filters")}</span>
            <Icon icon={adjustmentsHorizontalMini} className="size-5" />
            {count > 0 && (
              <span className="filter-badge min-w-5 h-5 px-1.5 rounded-full text-[0.6875rem] font-bold leading-5 text-center bg-primary text-white">
                {count}
              </span>
            )}
          </button>
          {open && (
            <Panel
              filters={filters}
              setFilters={setFilters}
              choices={choices}
              days={days}
              tagFields={tagFields}
              hasEnrollableSessions={hasEnrollableSessions}
              onClose={() => setOpen(false)}
            />
          )}
          {open && (
            <div
              className="filter-sheet-backdrop"
              onClick={() => setOpen(false)}
              aria-hidden="true"
            />
          )}
        </div>
        {view !== null && <ViewTabs view={view} slug={slug} onView={onView} />}
      </div>
      <ChipsBar
        chips={chipsOf(filters, choices, days, t)}
        filters={filters}
        setFilters={setFilters}
      />
    </div>
  );
}
