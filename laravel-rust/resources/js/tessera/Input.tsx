import type { ComponentProps } from "react";

import { Input as TextInput } from "@ui-sdk/react/input";

import { cx, look } from "./cx";
import { useControl } from "./field-context";
import { type InplaceShape, inplaceLook } from "./Inplace";

/** Django's `components/text-field.html` look, for a text input drawn outside React (write-in chips). */
export const INPUT_LOOK =
  "w-full px-3 py-2 text-base sm:text-sm rounded-lg border border-border aria-invalid:border-danger bg-bg-secondary text-foreground placeholder:text-foreground-muted disabled:opacity-50 disabled:cursor-not-allowed";
/**
 * Django's pre-Tessera field, which about a dozen templates still write by hand
 * (`class="w-full border border-border rounded-lg px-4 py-2 …"`): `look="legacy"` on `Input`,
 * `Textarea` and `Select`. When Django moves such a template to `{% tessera_field %}`, the React
 * page drops the `look`.
 */
export const LEGACY_FIELD_LOOK =
  "w-full border border-border aria-invalid:border-danger rounded-lg px-4 py-2 focus:outline-none focus:ring-2 focus:ring-primary";
/** NOTE: iOS Safari sizes its native date and time controls to their text and ignores w-full. */
const TEMPORAL = "min-w-0 max-w-full appearance-none";
const TEMPORAL_TYPES = new Set(["date", "time", "datetime-local"]);

const INPUT_MODES = {
  email: "email",
  tel: "tel",
  url: "url",
  number: "numeric",
  search: "search",
} as const;
const NO_SPELLCHECK = new Set(["email", "url", "tel", "password"]);

type TextType =
  | "text"
  | "email"
  | "url"
  | "tel"
  | "password"
  | "search"
  | "number"
  | "date"
  | "time"
  | "datetime-local"
  | "month"
  | "week"
  | "color";

export type InputProps = Omit<
  ComponentProps<typeof TextInput>,
  "type" | "render" | "className" | "children"
> & {
  className?: string;
  type?: TextType;
  /** `legacy`: Django's pre-Tessera field (`LEGACY_FIELD_LOOK`). */
  look?: "tessera" | "legacy";
  /** Django's `{% tessera_inplace %}`: the control dressed as the text it writes, in this shape. */
  inplace?: InplaceShape;
  /** With `inplace`: room for an `InplaceUnit` after the value. */
  unit?: boolean;
  /** The page's own classes are the whole look. */
  bare?: boolean;
};

/**
 * Django's `components/text-field.html`: a text input in Tessera's look, with the phone
 * keyboard and spellcheck its type calls for. Inside a `Field` it takes the field's id, name,
 * `required`, `aria-invalid` and `aria-describedby`.
 */
export function Input({
  type = "text",
  look: shape = "tessera",
  inplace,
  unit = false,
  className,
  bare,
  ...rest
}: InputProps) {
  const props = useControl(rest);
  return (
    <TextInput
      inputMode={INPUT_MODES[type as keyof typeof INPUT_MODES]}
      spellCheck={NO_SPELLCHECK.has(type) ? false : undefined}
      data-agent-secret={type === "password" ? "" : undefined}
      {...props}
      type={type}
      className={look(
        inplace
          ? inplaceLook(inplace, unit)
          : shape === "legacy"
            ? LEGACY_FIELD_LOOK
            : cx(INPUT_LOOK, TEMPORAL_TYPES.has(type) && TEMPORAL),
        className,
        bare,
      )}
    />
  );
}

/** A value the form carries and nobody sees: `<input type="hidden">`. */
export function HiddenInput(props: Omit<ComponentProps<"input">, "type">) {
  return <input {...props} type="hidden" />;
}
