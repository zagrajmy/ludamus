import type { ComponentProps } from "react";

import { look } from "./cx";
import { useControl } from "./field-context";
import { type InplaceShape, inplaceLook } from "./Inplace";
import { LEGACY_FIELD_LOOK } from "./Input";

const LOOK =
  "w-full px-3 py-2 text-base sm:text-sm rounded-lg border border-border aria-invalid:border-danger bg-bg-secondary text-foreground disabled:opacity-50 disabled:cursor-not-allowed";

/** A panel toolbar's select (a filter beside a list): smaller, with the focus ring. */
const SMALL =
  "text-sm border border-border rounded-lg px-3 py-1.5 bg-bg-secondary text-foreground focus:outline-none focus:ring-2 focus:ring-primary";

export type SelectOption = { value: string | number; label: string; disabled?: boolean };
export type SelectGroup = { label: string; options: SelectOption[] };

export type SelectProps = Omit<ComponentProps<"select">, "size"> & {
  /** `sm`: the toolbar select Django's panel lists write by hand (`timetable-log.html`). */
  size?: "md" | "sm";
  /** `legacy`: Django's pre-Tessera field (`LEGACY_FIELD_LOOK`). */
  look?: "tessera" | "legacy";
  /** Django's `{% tessera_inplace %}` select: dressed as the text it writes. */
  inplace?: Extract<InplaceShape, "select">;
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
export function Select({
  options,
  size = "md",
  look: shape = "tessera",
  inplace,
  className,
  bare,
  children,
  ...rest
}: SelectProps) {
  const props = useControl(rest);
  return (
    <select
      {...props}
      className={look(
        inplace
          ? inplaceLook(inplace)
          : shape === "legacy"
            ? LEGACY_FIELD_LOOK
            : size === "sm"
              ? SMALL
              : LOOK,
        className,
        bare,
      )}
    >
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
