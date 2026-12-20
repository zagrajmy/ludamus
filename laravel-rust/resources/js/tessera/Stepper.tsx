import { type KeyboardEvent, useEffect, useState } from "react";

import type { Translate } from "../i18n";

type T = Translate["t"];

import { Icon } from "../components/Icon";
import { minusMini, plusMini } from "../components/icons";

const PAGE_STEP = 10;
const BUTTON =
  "w-8 grid place-items-center bg-bg-tertiary text-foreground-secondary hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:text-foreground-secondary";

export type StepperProps = {
  name: string;
  id?: string;
  /**
   * Names the − / + buttons after their field ("Decrease: Hours"); the field's own label is the
   * caller's. Without it the buttons take `ariaLabel`.
   */
  label?: string;
  /** Django's `aria_label`: the input's accessible name, for a stepper with no `<label>`. */
  ariaLabel?: string;
  /** The value the server holds, as text; empty when there is none. */
  initial: string;
  min?: number;
  max: number;
  invalid?: boolean;
  describedBy?: string;
  /** Told the value as it changes, for a page that counts with it. */
  onValue?: (value: string) => void;
  t: T;
};

/**
 * Django's `components/stepper-field.html`: a whole number between − and + buttons. It steps,
 * clamps to its bounds on blur, disables a button at its bound, and posts a bare number.
 */
export function Stepper({
  name,
  id = `id_${name}`,
  label,
  ariaLabel,
  initial,
  min = 0,
  max,
  invalid = false,
  describedBy,
  onValue,
  t,
}: StepperProps) {
  const [value, setValue] = useState(initial);
  const named = label ?? ariaLabel;
  const decrease =
    named === undefined ? t("Decrease") : t("Decrease: %(label)s").replace("%(label)s", named);
  const increase =
    named === undefined ? t("Increase") : t("Increase: %(label)s").replace("%(label)s", named);
  useEffect(() => onValue?.(value), [value, onValue]);
  const number = value.trim() === "" ? null : Number(value);
  const known = number !== null && Number.isFinite(number);
  const clamp = (next: number) => String(Math.min(max, Math.max(min, Math.round(next))));
  const step = (by: number) => setValue(clamp((known ? number : min) + by));
  const commit = () => {
    if (value.trim() === "") return;
    setValue(known ? clamp(number) : "");
  };
  const keys: Record<string, () => void> = {
    ArrowUp: () => step(1),
    ArrowDown: () => step(-1),
    PageUp: () => step(PAGE_STEP),
    PageDown: () => step(-PAGE_STEP),
    Home: () => setValue(String(min)),
    End: () => setValue(String(max)),
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const action = keys[event.key];
    if (action) {
      event.preventDefault();
      action();
    }
  };
  return (
    <div
      className={`inline-flex self-start items-stretch rounded-lg border ${invalid ? "border-danger" : "border-border"} overflow-hidden has-[input:focus-visible]:border-border-focus has-[input:focus-visible]:shadow-[0_0_0_2px_var(--color-background),0_0_0_4px_var(--color-primary)]`}
    >
      <button
        type="button"
        tabIndex={-1}
        aria-controls={id}
        aria-label={decrease}
        disabled={known && number <= min}
        onClick={() => step(-1)}
        className={BUTTON}
      >
        <Icon icon={minusMini} className="w-4 h-4" />
      </button>
      <input
        type="text"
        role="spinbutton"
        inputMode="numeric"
        id={id}
        name={name}
        value={value}
        min={min}
        max={max}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={known ? number : undefined}
        aria-label={ariaLabel}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        onChange={(event) => setValue(event.target.value)}
        onBlur={commit}
        onKeyDown={onKeyDown}
        className="w-10 py-1.5 text-center text-base sm:text-sm border-0 bg-bg-secondary text-foreground tabular-nums focus:ring-0 focus-visible:shadow-none! disabled:opacity-50 disabled:cursor-not-allowed"
      />
      <button
        type="button"
        tabIndex={-1}
        aria-controls={id}
        aria-label={increase}
        disabled={known && number >= max}
        onClick={() => step(1)}
        className={BUTTON}
      >
        <Icon icon={plusMini} className="w-4 h-4" />
      </button>
    </div>
  );
}
