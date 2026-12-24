import type { ComponentProps } from "react";

import { Button } from "@ui-sdk/react/button";
import { Input } from "@ui-sdk/react/input";
import { Textarea } from "@ui-sdk/react/textarea";

import { Icon } from "../Icon";
import { xMarkOutline } from "../icons";

/** `import-recipe-row.html`'s hand-written field look, which no other template shares. */
const FIELD =
  "rounded-lg border border-border bg-bg-secondary text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary";
const FULL = "w-full px-3 py-2";
const COMPACT = "min-w-0 flex-1 px-2 py-1";

/** A recipe text field; `compact` is the slim pair a row of two sits in (raw → replacement). */
export function RecipeInput({
  compact = false,
  ...rest
}: Omit<ComponentProps<typeof Input>, "className" | "type" | "render"> & { compact?: boolean }) {
  return <Input {...rest} type="text" className={`${compact ? COMPACT : FULL} ${FIELD}`} />;
}

export function RecipeTextarea(
  props: Omit<ComponentProps<typeof Textarea>, "className" | "render">,
) {
  return <Textarea {...props} className={`${FULL} ${FIELD}`} />;
}

/**
 * A recipe select in the same look. `className` is its width (`w-full`, `min-w-0 flex-1`).
 */
export function RecipeSelect({
  className,
  ...rest
}: Omit<ComponentProps<"select">, "className"> & { className: string }) {
  return (
    /* tessera-lint: native — the platform's picker, as Django's; ui-sdk's select draws its own
       listbox, and Tessera's Select carries its field look, not this one. */
    <select {...rest} className={`${className} px-3 py-2 ${FIELD}`} />
  );
}

/** The × that removes one time or override row; its label names what it removes. */
export function RemoveRow({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <Button
      onClick={onRemove}
      className="shrink-0 text-foreground-muted hover:text-foreground"
      aria-label={label}
    >
      <Icon icon={xMarkOutline} className="w-4 h-4" />
    </Button>
  );
}
