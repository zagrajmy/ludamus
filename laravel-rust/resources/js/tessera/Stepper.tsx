import {
  NumberInput,
  NumberInputControl,
  NumberInputDecrement,
  NumberInputGroup,
  NumberInputIncrement,
} from "@ui-sdk/react/number-input";
import { useEffect, useState } from "react";

import { Icon } from "../components/Icon";
import { minusMini, plusMini } from "../components/icons";
import { useT } from "../i18n";
import { useControl } from "./field-context";

const BUTTON =
  "w-8 grid place-items-center bg-bg-tertiary text-foreground-secondary hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:text-foreground-secondary";
const INPUT =
  "w-10 py-1.5 text-center text-base sm:text-sm border-0 bg-bg-secondary text-foreground tabular-nums focus:ring-0 focus-visible:shadow-none! disabled:opacity-50 disabled:cursor-not-allowed";
/** Django's `stepper.ts`: the posted text stays a bare number, never "12 345". */
const PLAIN = { useGrouping: false, maximumFractionDigits: 0 } as const;

export type StepperProps = {
  /** The name it posts under; inside a `FieldScope` the field's own. */
  name?: string;
  /** Django's `id_<name>`; inside a `FieldScope` the field's own. */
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
  required?: boolean;
  disabled?: boolean;
  /** Told the value as it changes, for a page that counts with it. */
  onValue?: (value: string) => void;
};

const parse = (text: string) => {
  const number = text.trim() === "" ? null : Number(text);
  return number !== null && Number.isFinite(number) ? number : null;
};

/**
 * Django's `components/stepper-field.html`: a whole number between − and + buttons, on ui-sdk's
 * number input as Django's is on its web build. It steps, repeats while a button is held,
 * clamps to its bounds when committed, disables a button at its bound, and posts a bare number.
 * Inside a `FieldScope` it takes the field's id, name, `aria-invalid` and `aria-describedby`.
 */
export function Stepper({
  label,
  ariaLabel,
  initial,
  min = 0,
  max,
  onValue,
  ...rest
}: StepperProps) {
  const { t } = useT();
  const control = useControl<
    typeof rest & { "aria-invalid"?: boolean; "aria-describedby"?: string }
  >(rest);
  const [start] = useState(() => parse(initial));
  const [value, setValue] = useState(start);
  useEffect(() => onValue?.(value === null ? "" : String(value)), [value, onValue]);
  const named = label ?? ariaLabel;
  const decrease = named === undefined ? t("Decrease") : t("Decrease: %(label)s", { label: named });
  const increase = named === undefined ? t("Increase") : t("Increase: %(label)s", { label: named });
  return (
    <NumberInput
      className="inline-flex self-start"
      defaultValue={start}
      min={min}
      max={max}
      format={PLAIN}
      required={control.required}
      disabled={control.disabled}
      onValueChange={setValue}
    >
      <NumberInputGroup
        className={`inline-flex items-stretch rounded-lg border ${control["aria-invalid"] ? "border-danger" : "border-border"} overflow-hidden has-[input:focus-visible]:border-border-focus has-[input:focus-visible]:shadow-[0_0_0_2px_var(--color-background),0_0_0_4px_var(--color-primary)]`}
      >
        <NumberInputDecrement aria-label={decrease} className={BUTTON}>
          <Icon icon={minusMini} className="w-4 h-4" />
        </NumberInputDecrement>
        <NumberInputControl
          id={control.id}
          name={control.name}
          role="spinbutton"
          inputMode="numeric"
          min={min}
          max={max}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={value ?? undefined}
          aria-label={ariaLabel}
          aria-invalid={control["aria-invalid"] ? true : undefined}
          aria-describedby={control["aria-describedby"]}
          className={INPUT}
        />
        <NumberInputIncrement aria-label={increase} className={BUTTON}>
          <Icon icon={plusMini} className="w-4 h-4" />
        </NumberInputIncrement>
      </NumberInputGroup>
    </NumberInput>
  );
}
