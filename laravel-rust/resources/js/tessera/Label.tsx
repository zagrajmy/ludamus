import type { ComponentProps, ReactNode } from "react";

import { Label as NamedLabel } from "@ui-sdk/react/label";
import { useContext } from "react";

import { useT } from "../i18n";
import { look } from "./cx";
import { FieldContext } from "./field-context";

const LOOK = "block text-sm font-medium text-foreground-secondary first-letter:uppercase";
/**
 * Django's pre-Tessera label, written by hand in dozens of templates
 * (`block text-sm font-medium text-foreground-secondary mb-1`): `look="legacy"`. It marks
 * itself required only when told, as those templates do.
 */
const LEGACY = "block text-sm font-medium text-foreground-secondary mb-1";

type Looks = {
  /** `legacy`: Django's hand-written label (`LEGACY`). */
  look?: "tessera" | "legacy";
  /** A name only a screen reader reads (`sr-only`), as Django's hidden labels are; no automatic required mark. */
  visuallyHidden?: boolean;
  /** The page's own classes are the look: another Tessera part owns it. */
  bare?: boolean;
};

const labelLook = ({ look: shape, visuallyHidden, bare }: Looks, className?: string) =>
  look(visuallyHidden ? "sr-only" : shape === "legacy" ? LEGACY : LOOK, className, bare);

/** Django's required mark: a red asterisk for the eye, "(required)" for a screen reader. */
export function RequiredMark() {
  const { t } = useT();
  return (
    <>
      <span className="text-danger" aria-hidden="true">
        *
      </span>
      <span className="sr-only">{`(${t("required")})`}</span>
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
} & Looks;

/**
 * Django's `components/label.html`: the label of a field, with the required mark. Inside a
 * `Field` it points at the field's control.
 */
export function Label({
  required,
  look: shape,
  visuallyHidden,
  className,
  bare,
  children,
  htmlFor,
  ...rest
}: LabelProps) {
  const field = useContext(FieldContext);
  const own = !bare && !visuallyHidden && shape !== "legacy";
  return (
    <NamedLabel
      {...rest}
      htmlFor={htmlFor ?? field?.id}
      className={labelLook({ look: shape, visuallyHidden, bare }, className)}
    >
      {children}
      {(required ?? (own && field?.required)) && (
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
  look: shape,
  visuallyHidden,
  className,
  bare,
  children,
  ...rest
}: ComponentProps<"legend"> & { required?: boolean } & Looks) {
  return (
    <legend {...rest} className={labelLook({ look: shape, visuallyHidden, bare }, className)}>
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
