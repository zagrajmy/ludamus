import type { FieldError, FormErrors } from "@zagrajmy/core/contracts";

import { cx } from "../../ui/cx.js";
import type { Translator } from "../../ui/i18n.js";
import type { PostedForm } from "./model.js";

const INPLACE_BASE =
  "[font:inherit] [color:inherit] [letter-spacing:inherit] bg-transparent border-0 rounded-md px-1.5 py-0.5 -mx-1.5 -my-0.5 max-sm:text-base transition-[background-color,box-shadow] duration-150 hover:duration-0 hover:bg-foreground/5 focus:outline-none focus:ring-2 focus:ring-primary/40 placeholder:text-foreground-muted not-focus:outline-1 not-focus:outline-warm-400 dark:not-focus:outline-neutral-600 aria-invalid:outline-danger";

const INPLACE_LOOKS = {
  fit: "not-focus:outline-dotted field-sizing-content min-w-24 max-w-full",
  number:
    "not-focus:outline-dashed field-sizing-content min-w-10 text-center tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
  select: "not-focus:outline-dashed min-w-10 cursor-pointer",
  text: "not-focus:outline-dashed block w-[calc(100%+0.75rem)]",
  textarea:
    "not-focus:outline-dashed block w-[calc(100%+0.75rem)] [@supports(field-sizing:content)]:resize-none field-sizing-content placeholder-shown:min-h-[3lh]",
} as const;

export const inplaceLook = (
  look: keyof typeof INPLACE_LOOKS,
  unit = false
): string =>
  cx(INPLACE_BASE, INPLACE_LOOKS[look], unit && "pr-[calc(0.375rem+1ch)]");

export const INPUT_LOOK =
  "w-full px-3 py-2 text-base sm:text-sm rounded-lg border border-border aria-invalid:border-danger bg-bg-secondary text-foreground placeholder:text-foreground-muted disabled:opacity-50 disabled:cursor-not-allowed";

export const SELECT_LOOK =
  "w-full px-3 py-2 text-base sm:text-sm rounded-lg border border-border aria-invalid:border-danger bg-bg-secondary text-foreground disabled:opacity-50 disabled:cursor-not-allowed";

export const errorText = (translator: Translator, error: FieldError): string =>
  error.plural === null
    ? translator.t(error.msgid, error.vars)
    : translator.n(error.msgid, error.plural.msgid, error.plural.count, {
        ...error.vars,
      });

export const errorsOf = (
  errors: FormErrors,
  translator: Translator,
  key: string
): readonly string[] =>
  (errors[key] ?? []).map((error) => errorText(translator, error));

export const lastValue = (draft: PostedForm, name: string): string =>
  draft[name]?.at(-1) ?? "";

export const LABEL_LOOK =
  "flex flex-wrap items-baseline justify-between gap-x-4 w-full text-sm font-medium text-foreground-secondary first-letter:uppercase";
