import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import type { TagField } from "./schedule";

import { useT } from "../../i18n";
import { Button, IconButton } from "../../tessera/Button";
import { CheckboxToggle } from "../../tessera/Checkbox";
import { Input } from "../../tessera/Input";
import { Select } from "../../tessera/Select";
import { Tab, Tabs } from "../../tessera/Tabs";
import { listBulletOutline, tableCellsOutline, xMarkMini } from "../icons";
import { Combobox } from "./Combobox";
import {
  type Choices,
  chipsOf,
  emptyFilters,
  type Filters,
  type Option,
  STATUSES,
} from "./filtering";
import {
  ClearFilters,
  FILTER_LABEL,
  FilterChip,
  FilterLabel,
  FilterToggle,
  ScheduleSearch,
} from "./FilterParts";

export type View = "list" | "rooms";

const FILTER_INPUT = "filter-input transition-[border-color,box-shadow] duration-150";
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
      <FilterLabel htmlFor={id} id={`${id.replace(/-input$/, "")}-label`}>
        {label}
      </FilterLabel>
      {children}
    </div>
  );
}

function FilterSelect({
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
    <Select
      id={id}
      className={`${FILTER_INPUT}${className}`}
      value={value}
      options={[{ value: "", label: allLabel }, ...options]}
      onChange={(event) => onChange(event.target.value)}
    />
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
    <CheckboxToggle
      id={id}
      label={label}
      checked={checked}
      onChange={(event) => onChange(event.target.checked)}
    />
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
    (value) => ({
      value,
      label: statusLabels[value],
    }),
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
        <FilterSelect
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
          <Input
            type="number"
            id="age-filter"
            name="age"
            min={0}
            max={99}
            className={FILTER_INPUT}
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
          <FilterSelect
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
          <FilterSelect
            id="day-filter"
            value={filters.day}
            allLabel={t("All days")}
            options={choices.days}
            onChange={(day) => set({ day })}
          />
        </Field>
        <Field id="hour-filter" groupId="hour-filter-group" label={t("Hour")} hidden={!showHours}>
          <FilterSelect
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
            <FilterSelect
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
            <FilterChip
              key={chip.key}
              label={chip.label}
              removeLabel={removeLabel}
              onRemove={() => setFilters(chip.clear)}
            />
          ))}
          {chips.length > 0 && (
            <ClearFilters onClear={() => setFilters(() => ({ ...emptyFilters }))}>
              {t("Clear all")}
            </ClearFilters>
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
  const tabs: { key: View; href: string; label: string; icon: typeof listBulletOutline }[] = [
    { key: "list", href: `/event/${slug}/`, label: t("List"), icon: listBulletOutline },
    {
      key: "rooms",
      href: `/event/${slug}/?view=rooms`,
      label: t("Rooms"),
      icon: tableCellsOutline,
    },
  ];
  return (
    <div className="flex">
      <Tabs variant="segment" label={t("Schedule view")}>
        {tabs.map((tab) => (
          <Tab
            key={tab.key}
            tabKey={tab.key}
            href={tab.href}
            active={view === tab.key}
            icon={tab.icon}
            onClick={(event) => {
              event.preventDefault();
              onView(tab.key);
            }}
          >
            <span className="sr-only sm:not-sr-only">{tab.label}</span>
          </Tab>
        ))}
      </Tabs>
    </div>
  );
}

/** Under this height the filters are not worth opening where they are: about three rows of them. */
const USABLE_PANEL_HEIGHT = 320;
/** What stays above the toggle: the sticky navigation bar and a little air. */
const TOGGLE_CLEARANCE = 72;

const roomBelow = (trigger: HTMLElement) => {
  const viewport = globalThis.visualViewport;
  const bottom = viewport ? viewport.offsetTop + viewport.height : globalThis.innerHeight;
  return Math.max(0, bottom - trigger.getBoundingClientRect().bottom - 4 - 16);
};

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
    element.style.setProperty("--filter-panel-room", `${roomBelow(trigger)}px`);
  };

  // A cover can leave the toggle on the last line of the screen, where the panel would open with
  // no height at all. The page moves up to show it.
  const makeRoom = () => {
    const element = panel.current;
    const trigger = toggle.current;
    if (!element || !trigger || isSheet()) {
      return;
    }
    const wanted = element.scrollHeight;
    const room = roomBelow(trigger);
    if (room >= Math.min(wanted, USABLE_PANEL_HEIGHT)) {
      return;
    }
    const above = trigger.getBoundingClientRect().top - TOGGLE_CLEARANCE;
    document
      .getElementById("app-scroll")
      ?.scrollBy({ behavior: "instant", top: Math.max(0, Math.min(wanted - room, above)) });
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
    makeRoom();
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
  choices: Choices;
  tagFields: TagField[];
  hasEnrollableSessions: boolean;
  bookmarkable: boolean;
  view: View | null;
  onView: (view: View) => void;
  slug: string;
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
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
        <ScheduleSearch
          label={t("Search by name or text...")}
          value={filters.q}
          onSearch={(q) => setFilters((current) => ({ ...current, q }))}
        />
        <div ref={wrapper} className="filters-popover-wrapper relative overflow-visible">
          <FilterToggle
            ref={toggle}
            label={t("Filters")}
            open={open}
            count={chipCount}
            onToggle={() => setOpen(!open)}
          />
          <div
            ref={panel}
            id="filter-panel"
            className={`filter-panel${open ? " is-open" : ""}`}
            onKeyDown={holdTab}
          >
            <div className="filter-sheet-header items-center justify-between gap-3 px-6 py-4 border-b border-border">
              <h2 id="filter-sheet-title" className={FILTER_LABEL}>
                {t("Filters")}
              </h2>
              <IconButton
                id="filter-close"
                icon={xMarkMini}
                label={t("Close filters")}
                onClick={closeAndReturn}
              />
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
              <Button type="button" id="filter-apply" onClick={closeAndReturn}>
                {t("Apply filters")}
              </Button>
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
