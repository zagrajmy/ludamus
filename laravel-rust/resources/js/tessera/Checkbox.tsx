import type { ComponentProps, ReactNode } from "react";

import { Icon, type IconData } from "../components/Icon";
import { cx, look } from "./cx";
import { FieldError, FieldScope, HelpText } from "./Field";
import { useControl } from "./field-context";

const BOX =
  "rounded border border-border accent-primary shrink-0 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:ring-offset-2";

type BoxProps = Omit<ComponentProps<"input">, "type" | "size"> & {
  /** The box's size classes; `w-4 h-4` unless given. */
  size?: string;
  /** The page's own classes are the look: its Django template writes this checkbox by hand. */
  bare?: boolean;
  /** Some of the rows a "select all" box stands for are ticked, and not all. */
  indeterminate?: boolean;
};

/**
 * Django's `components/checkbox-field.html`: the browser's checkbox in Tessera's colours. With
 * `label` it wraps itself in a `<label>`; without one the caller names it (`aria-label`,
 * `aria-labelledby`, or a `Label` pointing at its id).
 *
 * NOTE: the native element, not `@ui-sdk/react/checkbox`: that one is a `<button
 * role="checkbox">` beside a hidden input, which `accent-primary` does not paint.
 */
export function Checkbox({
  label,
  size = "w-4 h-4",
  className,
  bare,
  indeterminate,
  ...rest
}: BoxProps & { label?: ReactNode }) {
  const props = useControl(rest);
  // NOTE: the browser takes this state from a property only; there is no attribute for it.
  const mark = (input: HTMLInputElement | null) => {
    if (input && indeterminate !== undefined) input.indeterminate = indeterminate;
  };
  const box = (
    <input ref={mark} {...props} type="checkbox" className={look(cx(size, BOX), className, bare)} />
  );
  if (label === undefined) {
    return box;
  }
  return (
    <label className="inline-flex items-center cursor-pointer select-none">
      {box}
      <span className="ml-2 text-sm text-foreground">{label}</span>
    </label>
  );
}

/**
 * Django's `{% tessera_checkbox_toggle %}`: a checkbox in a filled label, so a row of flags
 * reads as options. The box stays visible as on/off.
 */
export function CheckboxToggle({ label, ...rest }: BoxProps & { id: string; label: ReactNode }) {
  return (
    <label className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-bg-tertiary text-sm font-medium text-foreground whitespace-nowrap cursor-pointer select-none transition-colors duration-150 hover:bg-border has-checked:bg-primary-light has-checked:text-primary">
      <Checkbox {...rest} />
      <span>{label}</span>
    </label>
  );
}

/**
 * Django's `{% tessera_icon_toggle %}`: a two-state icon over a visually hidden checkbox. Shows
 * `offIcon` until checked, then `onIcon`; `label` is its accessible name.
 */
export function IconToggle({
  onIcon,
  offIcon,
  label,
  title,
  ...rest
}: Omit<ComponentProps<"input">, "type" | "className"> & {
  onIcon: IconData;
  offIcon: IconData;
  label: string;
  title?: string;
}) {
  return (
    <label
      title={title}
      className="group inline-flex items-center justify-center p-1.5 rounded-full cursor-pointer bg-bg-tertiary text-foreground-muted transition-colors hover:text-foreground border border-transparent hover:border-border has-checked:text-foreground has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary"
    >
      <input {...rest} type="checkbox" className="peer sr-only" />
      <span className="sr-only">{label}</span>
      <Icon icon={onIcon} className="w-4 h-4 hidden peer-checked:block" />
      <Icon icon={offIcon} className="w-4 h-4 peer-checked:hidden" />
    </label>
  );
}

/**
 * Django's `{% tessera_field %}` for a checkbox (`render_checkbox_field`): the box with its label
 * inline, then the help text and the error, which the box is described by.
 */
export function CheckboxField({
  name,
  id,
  label,
  help,
  error,
  className,
  ...rest
}: Omit<BoxProps, "name" | "id"> & {
  name: string;
  id?: string;
  label: ReactNode;
  help?: string;
  error?: string | undefined;
  /** Django's `extra_class`: page layout around the field. */
  className?: string;
}) {
  return (
    <FieldScope name={name} id={id} help={error === undefined ? help : undefined} error={error}>
      <div className={cx("flex gap-y-0.5 not-last:mb-4 flex-col", className)}>
        <Checkbox {...rest} label={label} />
        <HelpText />
        <FieldError />
      </div>
    </FieldScope>
  );
}
