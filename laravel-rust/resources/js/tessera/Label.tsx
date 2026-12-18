import type { ComponentProps, ReactNode } from "react";

import { Label as NamedLabel } from "@ui-sdk/react/label";
import { useContext } from "react";

import { useT } from "../i18n";
import { look } from "./cx";
import { FieldContext } from "./field-context";

const LOOK = "block text-sm font-medium text-foreground-secondary first-letter:uppercase";

/** Django's required mark: a red asterisk for the eye, "(required)" for a screen reader. */
export function RequiredMark() {
  const { t } = useT();
  return (
    <>
      <span className="text-danger" aria-hidden="true">
        *
      </span>
      <span className="sr-only">({t("required")})</span>
    </>
  );
}

export type LabelProps = Omit<
  ComponentProps<typeof NamedLabel>,
  "render" | "className" | "children"
> & {
  className?: string;
  children: ReactNode;
  /** Shows the required mark; inside a `Field` it follows the field unless given. */
  required?: boolean;
  /** The page's own classes are the look: its Django template writes this label by hand. */
  bare?: boolean;
};

/**
 * Django's `components/label.html`: the label of a field, with the required mark. Inside a
 * `Field` it points at the field's control.
 */
export function Label({ required, className, bare, children, htmlFor, ...rest }: LabelProps) {
  const field = useContext(FieldContext);
  return (
    <NamedLabel {...rest} htmlFor={htmlFor ?? field?.id} className={look(LOOK, className, bare)}>
      {children}
      {(required ?? (!bare && field?.required)) && (
        <>
          {" "}
          <RequiredMark />
        </>
      )}
    </NamedLabel>
  );
}

/** The `<legend>` naming a fieldset of choices, in the label's look. */
export function Legend({
  required = false,
  className,
  bare,
  children,
  ...rest
}: ComponentProps<"legend"> & { required?: boolean; bare?: boolean }) {
  return (
    <legend {...rest} className={look(LOOK, className, bare)}>
      {children}
      {required && (
        <>
          {" "}
          <RequiredMark />
        </>
      )}
    </legend>
  );
}
