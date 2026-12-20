import type { ComponentProps } from "react";

import { Textarea as TextArea } from "@ui-sdk/react/textarea";

import { cx, look } from "./cx";
import { useControl } from "./field-context";
import { type InplaceShape, inplaceLook } from "./Inplace";
import { LEGACY_FIELD_LOOK } from "./Input";

const LOOK =
  "w-full px-3 py-2 rounded-lg border border-border aria-invalid:border-danger bg-bg-secondary text-foreground placeholder:text-foreground-muted disabled:opacity-50 disabled:cursor-not-allowed";
const PROSE = "text-base sm:text-sm leading-relaxed";
const MONOSPACE = "font-mono text-base sm:text-xs";

export type TextareaProps = Omit<
  ComponentProps<typeof TextArea>,
  "render" | "className" | "children"
> & {
  className?: string;
  monospace?: boolean;
  /** `legacy`: Django's pre-Tessera field (`LEGACY_FIELD_LOOK`). */
  look?: "tessera" | "legacy";
  /** Django's `{% tessera_inplace %}` textarea: dressed as the text it writes. */
  inplace?: Extract<InplaceShape, "textarea">;
  /** The page's own classes are the whole look (the Markdown editor's mirror). */
  bare?: boolean;
};

/**
 * Django's `components/textarea.html`, four rows unless told otherwise. The Markdown editor is
 * `components/MarkdownTextarea`, which wraps this.
 */
export function Textarea({
  rows = 4,
  monospace = false,
  look: shape = "tessera",
  inplace,
  className,
  bare,
  ...rest
}: TextareaProps) {
  const props = useControl(rest);
  const own = inplace
    ? inplaceLook(inplace)
    : shape === "legacy"
      ? cx(LEGACY_FIELD_LOOK, monospace && "font-mono")
      : cx(LOOK, monospace ? MONOSPACE : PROSE);
  return <TextArea {...props} rows={rows} className={look(own, className, bare)} />;
}
