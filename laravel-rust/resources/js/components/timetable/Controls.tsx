import type { ComponentProps, ReactNode } from "react";

import { Button } from "@ui-sdk/react/button";
import { Input } from "@ui-sdk/react/input";
import { Label } from "@ui-sdk/react/label";
import { Toggle, ToggleGroup } from "@ui-sdk/react/toggle";

type Press = ComponentProps<typeof Button>["onClick"];

/** The timetable toolbars' muted label ("Track:", "Day:", the room pager's range). */
export function ToolbarLabel({
  htmlFor,
  className,
  children,
}: {
  htmlFor: string;
  /** Page layout around it (`sm:ml-2`). */
  className?: string;
  children: ReactNode;
}) {
  return (
    <Label
      htmlFor={htmlFor}
      className={`text-sm text-foreground-muted${className ? ` ${className}` : ""}`}
    >
      {children}
    </Label>
  );
}

export type ChipOption = { value: string; label: ReactNode };

/**
 * `timetable-filter-chips.html`: one row of pills that narrows the sessions to assign to one
 * value. The pressed chip wears `tone`; arrow keys move between chips.
 */
export function FilterChips({
  id,
  label,
  tone,
  options,
  value,
  onPick,
}: {
  id: string;
  label: string;
  tone: string;
  options: ChipOption[];
  value: string;
  onPick: (value: string) => void;
}) {
  return (
    <ToggleGroup
      className="flex flex-wrap items-center gap-1"
      aria-labelledby={id}
      value={[value]}
      deselectable={false}
      onValueChange={(picked) => {
        const next = picked.at(0);
        if (next !== undefined) onPick(next);
      }}
    >
      <span id={id} className="text-xs text-foreground-muted mr-1">
        {label}
      </span>
      {options.map((option) => (
        <Toggle
          key={option.value}
          value={option.value}
          className={`px-2 py-0.5 rounded-full text-xs cursor-pointer ${option.value === value ? tone : "bg-bg-tertiary text-foreground-secondary hover:bg-bg-tertiary/70"}`}
        >
          {option.label}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}

/** The browse pane's search, `timetable-browse-pane.html`'s hand-written input. */
export function SessionSearch({
  label,
  placeholder,
  value,
  onSearch,
}: {
  label: string;
  placeholder: string;
  value: string;
  onSearch: (search: string) => void;
}) {
  return (
    <Input
      type="text"
      name="search"
      value={value}
      aria-label={label}
      placeholder={placeholder}
      onChange={(event) => onSearch(event.currentTarget.value)}
      className="w-full text-sm border border-border rounded-lg px-2 py-1 focus:outline-none focus:ring-2 focus:ring-primary"
    />
  );
}

/**
 * A session waiting for a room (`timetable-session-list.html`): a press opens its details, and
 * `timetable-grid.ts` drags it onto the grid by its `data-*`.
 */
export function UnplacedCard({
  sessionId,
  minutes,
  participantsLimit,
  onOpen,
  children,
}: {
  sessionId: number;
  minutes: number;
  participantsLimit: number;
  onOpen: Press;
  children: ReactNode;
}) {
  return (
    <Button
      className="card p-3 cursor-pointer transition block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      draggable
      data-session-pk={sessionId}
      data-duration={minutes}
      data-participants-limit={participantsLimit}
      onClick={onOpen}
    >
      {children}
    </Button>
  );
}

/** A clash's "Show session" in the conflict panel, in the clash's own colour. */
export function ConflictLink({
  error,
  onOpen,
  children,
}: {
  error: boolean;
  onOpen: Press;
  children: ReactNode;
}) {
  return (
    <Button
      className={`mt-1 text-xs underline ${error ? "text-danger hover:text-danger-text" : "text-warning hover:text-warning-text"}`}
      onClick={onOpen}
    >
      {children}
    </Button>
  );
}

/** The assign-mode banner's way out, `#assign-mode-cancel`; `timetable-grid.ts` wires it. */
export function AssignModeCancel({ children }: { children: ReactNode }) {
  return (
    <Button
      id="assign-mode-cancel"
      className="whitespace-nowrap rounded border border-primary/40 px-2 py-1 text-xs font-medium hover:bg-primary/20 transition"
    >
      {children}
    </Button>
  );
}

/**
 * A scheduled session's "Schedule confirmed" box on the confirmations page
 * (`confirmation-facilitator-card.html`): the browser's checkbox in `accent-primary`.
 */
export function ScheduleConfirmedBox({
  label,
  confirmed,
  onConfirm,
}: {
  label: string;
  confirmed: boolean;
  onConfirm: (confirmed: boolean) => void;
}) {
  return (
    /* tessera-lint: native — Django's bare `accent-primary` box; ui-sdk's checkbox is a button
       with role="checkbox" that accent-primary cannot paint, and Tessera's Checkbox adds a border. */
    <input
      type="checkbox"
      className="mt-0.5 size-4 accent-primary"
      aria-label={label}
      defaultChecked={confirmed}
      onChange={(event) => onConfirm(event.currentTarget.checked)}
    />
  );
}
