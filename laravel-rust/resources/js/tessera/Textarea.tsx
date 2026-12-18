import type { ComponentProps } from "react";

import { Textarea as TextArea } from "@ui-sdk/react/textarea";

import { cx, look } from "./cx";
import { useControl } from "./field-context";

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
  /** The page's own classes are the look: its Django template writes this textarea by hand. */
  bare?: boolean;
};

/**
 * Django's `components/textarea.html`, four rows unless told otherwise. The Markdown editor is
 * `components/MarkdownTextarea`, which wraps this.
 */
export function Textarea({ rows = 4, monospace = false, className, bare, ...rest }: TextareaProps) {
  const props = useControl(rest);
  return (
    <TextArea
      {...props}
      rows={rows}
      className={look(cx(LOOK, monospace ? MONOSPACE : PROSE), className, bare)}
    />
  );
}
