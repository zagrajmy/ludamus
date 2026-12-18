import type { ComponentProps, ReactNode } from "react";

import { useContext, useMemo } from "react";

import { cx, look } from "./cx";
import { errorId, FieldContext, helpId } from "./field-context";
import { Label } from "./Label";

type ScopeProps = {
  /** The control's name; its id is Django's `id_<name>` unless `id` says otherwise. */
  name: string;
  id?: string;
  required?: boolean;
  disabled?: boolean;
  /** The help text `HelpText` shows; the control's `aria-describedby` names it. */
  help?: string | undefined;
  /** The error `FieldError` shows; the control is `aria-invalid` and described by it. */
  error?: string | undefined;
  children: ReactNode;
};

/**
 * Wires a control to its label, help text and error without drawing anything: for a page whose
 * Django template lays the field out by hand. `Label`, `Input`, `Textarea`, `Select`,
 * `Checkbox`, `HelpText` and `FieldError` inside it find each other.
 *
 * NOTE: not `@ui-sdk/react/field`. Its label points at an id it generates, and a control given
 * Django's `id_<name>` is then no longer the label's target; and its error part replaces the
 * browser's own validation bubble, which Django's pages show.
 */
export function FieldScope({
  name,
  id = `id_${name}`,
  required = false,
  disabled = false,
  help,
  error,
  children,
}: ScopeProps) {
  const wiring = useMemo(
    () => ({ id, name, required, disabled, help, error }),
    [id, name, required, disabled, help, error],
  );
  return <FieldContext value={wiring}>{children}</FieldContext>;
}

/** Django's `render_help_text`: the field's hint. Shows nothing without one. */
export function HelpText({
  className,
  bare,
  children,
  ...rest
}: ComponentProps<"p"> & { bare?: boolean }) {
  const field = useContext(FieldContext);
  const text = children ?? field?.help;
  if (text === undefined || text === null || text === "") {
    return null;
  }
  return (
    <p
      id={field ? helpId(field.id) : undefined}
      {...rest}
      className={look("text-xs mt-1 text-foreground-muted", className, bare)}
    >
      {text}
    </p>
  );
}

/** Django's `render_errors`: the field's error, which its control is described by. */
export function FieldError({
  className,
  bare,
  children,
  ...rest
}: ComponentProps<"p"> & { bare?: boolean }) {
  const field = useContext(FieldContext);
  const text = children ?? field?.error;
  if (text === undefined || text === null || text === "") {
    return null;
  }
  return (
    <p
      id={field ? errorId(field.id) : undefined}
      {...rest}
      className={look("text-xs mt-1 text-danger", className, bare)}
    >
      {text}
    </p>
  );
}

/** Django's `{% tessera_errors %}`: the errors of the form as a whole. */
export function FormErrors({ errors }: { errors: (string | undefined)[] }) {
  return (
    <>
      {errors
        .filter((error) => error !== undefined && error !== "")
        .map((error) => (
          <div key={error} role="alert" className="alert alert-danger text-sm mb-4">
            {error}
          </div>
        ))}
    </>
  );
}

/**
 * Django's `{% tessera_field %}`: label, control, help text and errors, stacked, or side by
 * side from `sm` up with `layout="horizontal"`. The control is the child.
 */
export function Field({
  label,
  layout = "vertical",
  labelAction,
  className,
  children,
  ...scope
}: Omit<ScopeProps, "children"> & {
  label: ReactNode;
  layout?: "vertical" | "horizontal";
  /** Sits at the far end of the label's row, as `label_action_template` does. */
  labelAction?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const named = <Label>{label}</Label>;
  const heading = labelAction ? (
    <div className="flex items-center justify-between gap-3">
      {named}
      {labelAction}
    </div>
  ) : (
    named
  );
  const controls = (
    <>
      {children}
      {scope.error === undefined && <HelpText />}
      <FieldError />
    </>
  );
  return (
    <FieldScope {...scope} help={scope.error === undefined ? scope.help : undefined}>
      <div
        className={cx(
          "flex gap-y-0.5 not-last:mb-4",
          layout === "vertical" ? "flex-col" : "max-sm:flex-col",
          className,
        )}
      >
        {layout === "horizontal" ? (
          <>
            <div className="sm:w-1/3 sm:pt-2">{heading}</div>
            <div className="sm:w-2/3">{controls}</div>
          </>
        ) : (
          <>
            {heading}
            {controls}
          </>
        )}
      </div>
    </FieldScope>
  );
}
