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
  /** The error, or errors, `FieldError` shows; the control is `aria-invalid` and described by it. */
  error?: string | string[] | undefined;
  children: ReactNode;
};

const listOf = (error: string | string[] | undefined) =>
  (Array.isArray(error) ? error : [error]).filter(
    (text): text is string => text !== undefined && text !== "",
  );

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
  const key = listOf(error).join("\n");
  const wiring = useMemo(() => {
    const errors = key === "" ? [] : key.split("\n");
    return { id, name, required, disabled, help, errors, error: errors.join(" ") || undefined };
  }, [id, name, required, disabled, help, key]);
  return <FieldContext value={wiring}>{children}</FieldContext>;
}

const HELP_LOOKS = {
  tessera: "text-xs mt-1 text-foreground-muted",
  /** Django's pre-Tessera field: `<p class="mt-1 text-sm text-foreground-muted">`. */
  legacy: "mt-1 text-sm text-foreground-muted",
} as const;

/** Django's `render_help_text`: the field's hint. Shows nothing without one. */
export function HelpText({
  look: shape = "tessera",
  className,
  bare,
  children,
  ...rest
}: ComponentProps<"p"> & { look?: keyof typeof HELP_LOOKS; bare?: boolean }) {
  const field = useContext(FieldContext);
  const text = children ?? field?.help;
  if (text === undefined || text === null || text === "") {
    return null;
  }
  return (
    <p
      id={field ? helpId(field.id) : undefined}
      {...rest}
      className={look(HELP_LOOKS[shape], className, bare)}
    >
      {text}
    </p>
  );
}

const ERROR_LOOKS = {
  /** `render_errors`: what `{% tessera_field %}` prints. */
  tessera: "text-xs mt-1 text-danger",
  /** `components/dynamic-field.html`'s error lines. */
  dynamic: "text-sm text-danger",
  /** Django's pre-Tessera field: `<p class="mt-1 text-sm text-danger">`, written by hand. */
  legacy: "mt-1 text-sm text-danger",
} as const;

/**
 * Django's `render_errors`: the field's errors, which its control is described by. One error is
 * one `<p>`; several, or `announce`, sit in a `<div>` that carries the id. `announce` is the
 * `role="alert"` block a Django template writes by hand under a group of controls (the
 * duration steppers), read out as soon as it shows.
 */
export function FieldError({
  className,
  bare,
  look: shape = "tessera",
  announce = false,
  children,
  ...rest
}: Omit<ComponentProps<"p">, "children"> & {
  bare?: boolean;
  look?: keyof typeof ERROR_LOOKS;
  announce?: boolean;
  children?: ReactNode;
}) {
  const field = useContext(FieldContext);
  const own = children === undefined || children === null || children === "";
  const errors = own ? (field?.errors ?? []) : [children];
  if (errors.length === 0) {
    return null;
  }
  const id = field ? errorId(field.id) : undefined;
  const line = look(ERROR_LOOKS[shape], className, bare);
  if (errors.length === 1 && !announce && shape !== "dynamic") {
    return (
      <p id={id} {...rest} className={line}>
        {errors[0]}
      </p>
    );
  }
  return (
    <div id={id} role={announce ? "alert" : undefined}>
      {errors.map((error, at) => (
        <p key={at} {...rest} className={line}>
          {error}
        </p>
      ))}
    </div>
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
  flush = false,
  className,
  children,
  ...scope
}: Omit<ScopeProps, "children"> & {
  label: ReactNode;
  layout?: "vertical" | "horizontal";
  /** Sits at the far end of the label's row, as `label_action_template` does. */
  labelAction?: ReactNode;
  /**
   * Drops `{% tessera_field %}`'s `not-last:mb-4`, so the stack or grid around it does the
   * spacing (`space-y-*`, `gap-*`); a wrapper `<div>` did the same.
   */
  flush?: boolean;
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
    <FieldScope {...scope} help={listOf(scope.error).length === 0 ? scope.help : undefined}>
      <div
        className={cx(
          "flex gap-y-0.5",
          !flush && "not-last:mb-4",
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
