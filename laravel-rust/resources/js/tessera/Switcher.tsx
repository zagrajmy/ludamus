import type { ReactNode } from "react";

import { Icon, type IconData } from "../components/Icon";
import { Pressable } from "./Button";

export type Segment = { value: string; label: ReactNode; title?: string; icon?: IconData };

const SEGMENT_LOOK =
  "flex items-center justify-center h-8 rounded-md cursor-pointer text-foreground-muted transition-colors peer-hover:text-foreground peer-checked:bg-bg-secondary peer-checked:text-foreground peer-checked:shadow-sm peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary";

/**
 * Django's `{% tessera_switcher %}`: a segmented radio group whose checked segment is highlighted
 * by `peer-checked`. A labelled segment shows its words beside the icon.
 */
export function Switcher({
  name,
  segments,
  value,
  onChange,
  label,
  labelled = false,
}: {
  name: string;
  segments: Segment[];
  value: string;
  onChange: (value: string) => void;
  label?: string;
  labelled?: boolean;
}) {
  return (
    <fieldset
      className="inline-flex items-center gap-0.5 rounded-lg p-0.5 bg-bg-tertiary"
      role="radiogroup"
      aria-label={label}
    >
      {segments.map((segment) => (
        <label key={segment.value} className="relative" title={segment.title}>
          <input
            type="radio"
            name={name}
            value={segment.value}
            id={`${name}-${segment.value}`}
            className="sr-only peer"
            checked={value === segment.value}
            onChange={() => onChange(segment.value)}
          />
          <span
            className={
              labelled
                ? `${SEGMENT_LOOK} gap-1.5 px-2.5 text-sm font-medium`
                : `${SEGMENT_LOOK} w-8`
            }
          >
            {labelled ? (
              <>
                {segment.icon && <Icon icon={segment.icon} className="w-4 h-4" />}
                <span>{segment.label}</span>
              </>
            ) : (
              <>
                <span className="sr-only">{segment.label}</span>
                {segment.icon && <Icon icon={segment.icon} className="w-4 h-4" />}
              </>
            )}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

export type Choice = { value: string; label: ReactNode; lang?: string };

const CHOICE_BUTTON =
  "flex items-center gap-1.5 h-8 px-3 rounded-md text-sm font-medium cursor-pointer text-foreground-muted transition-colors hover:text-foreground aria-pressed:bg-bg-secondary aria-pressed:text-foreground aria-pressed:shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";

/**
 * Django's `{% tessera_choice_buttons %}` with its `{% tessera_choice_button %}`s: the switcher's
 * track for a choice that takes effect at once. Each choice submits the surrounding form with
 * `name=value`, and `aria-pressed` marks the current one. The group's name comes from the
 * `<fieldset>` and `<legend>` around it.
 */
export function ChoiceButtons({
  name,
  selected,
  choices,
}: {
  name: string;
  selected: string;
  choices: Choice[];
}) {
  return (
    <div className="inline-flex items-center gap-0.5 rounded-lg p-0.5 bg-bg-tertiary">
      {choices.map((choice) => (
        <Pressable
          key={choice.value}
          type="submit"
          name={name}
          value={choice.value}
          lang={choice.lang}
          aria-pressed={selected === choice.value}
          className={CHOICE_BUTTON}
        >
          {choice.label}
        </Pressable>
      ))}
    </div>
  );
}
