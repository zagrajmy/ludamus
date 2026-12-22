import type { ComponentProps, ReactNode, Ref } from "react";

import { Button } from "@ui-sdk/react/button";
import { Input } from "@ui-sdk/react/input";
import { Label } from "@ui-sdk/react/label";

import { Icon } from "../Icon";
import { adjustmentsHorizontalMini, magnifyingGlassMini } from "../icons";

/** `event.html`'s `label_class`: the filter panel's field labels and its sheet title. */
export const FILTER_LABEL = "text-xs font-bold uppercase tracking-widest text-foreground-muted";

/** A filter panel field's label, as `event.html` writes it by hand. */
export function FilterLabel({
  htmlFor,
  id,
  children,
}: {
  htmlFor: string;
  id: string;
  children: ReactNode;
}) {
  return (
    <Label className={FILTER_LABEL} htmlFor={htmlFor} id={id}>
      {children}
    </Label>
  );
}

/** The schedule's search box, `#session-filter`: its placeholder is its name. */
export function ScheduleSearch({
  label,
  value,
  onSearch,
}: {
  label: string;
  value: string;
  onSearch: (query: string) => void;
}) {
  return (
    <div className="relative flex-1">
      <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-foreground-muted">
        <Icon icon={magnifyingGlassMini} className="size-5" />
      </span>
      <Input
        type="text"
        className="filter-input w-full pl-11 pr-4 py-2.5 sm:py-3 rounded-2xl border border-border text-sm font-medium bg-bg-secondary text-foreground placeholder:text-foreground-muted placeholder:font-normal transition-[border-color,box-shadow] duration-150"
        id="session-filter"
        placeholder={label}
        aria-label={label}
        autoComplete="off"
        value={value}
        onChange={(event) => onSearch(event.target.value)}
      />
    </div>
  );
}

/**
 * `#filter-toggle`: opens the filter panel it controls, and counts the active filters in its
 * badge (`filters.css` shows it on `.is-visible`).
 */
export function FilterToggle({
  ref,
  label,
  open,
  count,
  onToggle,
}: {
  ref: Ref<HTMLButtonElement>;
  label: string;
  open: boolean;
  count: number;
  onToggle: () => void;
}) {
  return (
    <Button
      ref={ref}
      id="filter-toggle"
      className="filter-toggle filter-toggle-anchor inline-flex h-full items-center gap-2 p-2.5 sm:p-3 rounded-2xl text-sm font-semibold border border-border whitespace-nowrap cursor-pointer bg-bg-secondary text-foreground-muted transition-[color,background-color,border-color,box-shadow] duration-150"
      aria-expanded={open}
      aria-controls="filter-panel"
      aria-label={label}
      onClick={onToggle}
    >
      <span className="hidden sm:inline">{label}</span>
      <Icon icon={adjustmentsHorizontalMini} className="w-5 h-5" />
      <span
        id="active-filter-count"
        className={`filter-badge${count > 0 ? " is-visible" : ""} hidden min-w-5 h-5 px-1.5 rounded-full text-[0.6875rem] font-bold leading-5 text-center bg-primary text-white`}
      >
        {count > 0 ? count : ""}
      </span>
    </Button>
  );
}

/** An active filter in the chips bar; its × (`.filter-chip button`) removes it. */
export function FilterChip({
  label,
  removeLabel,
  onRemove,
}: {
  label: string;
  removeLabel: string;
  onRemove: ComponentProps<typeof Button>["onClick"];
}) {
  return (
    <span className="filter-chip">
      {label}
      <Button aria-label={`${removeLabel}: ${label}`} onClick={onRemove}>
        ×
      </Button>
    </span>
  );
}

/** The chips bar's "Clear all" (`.filter-chips-clear`). */
export function ClearFilters({
  onClear,
  children,
}: {
  onClear: ComponentProps<typeof Button>["onClick"];
  children: ReactNode;
}) {
  return (
    <Button className="filter-chips-clear" onClick={onClear}>
      {children}
    </Button>
  );
}
