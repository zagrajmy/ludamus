import type { ComponentProps } from "react";

import { look } from "./cx";
import { useControl } from "./field-context";

const LOOK =
  "w-full px-3 py-2 text-base sm:text-sm rounded-lg border border-border aria-invalid:border-danger bg-bg-secondary text-foreground disabled:opacity-50 disabled:cursor-not-allowed";

export type SelectOption = { value: string | number; label: string; disabled?: boolean };
export type SelectGroup = { label: string; options: SelectOption[] };

export type SelectProps = ComponentProps<"select"> & {
  /** Django's form mode: the choices, flat or under `<optgroup>`s. Omit to pass `<option>`s. */
  options?: (SelectOption | SelectGroup)[];
  /** The page's own classes are the look: its Django template writes this select by hand. */
  bare?: boolean;
};

const option = (item: SelectOption) => (
  <option key={item.value} value={item.value} disabled={item.disabled}>
    {item.label}
  </option>
);

/**
 * Django's `{% select %}` and `components/select.html`: the browser's own `<select>` in
 * Tessera's look.
 *
 * NOTE: the native element, not `@ui-sdk/react/select`: that one draws its own listbox, which
 * no CSS makes look like the platform's picker Django shows.
 */
export function Select({ options, className, bare, children, ...rest }: SelectProps) {
  const props = useControl(rest);
  return (
    <select {...props} className={look(LOOK, className, bare)}>
      {options?.map((item) =>
        "options" in item ? (
          <optgroup key={item.label} label={item.label}>
            {item.options.map(option)}
          </optgroup>
        ) : (
          option(item)
        ),
      )}
      {children}
    </select>
  );
}
