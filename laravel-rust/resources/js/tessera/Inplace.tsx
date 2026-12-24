import type { ReactNode } from "react";

const BASE =
  "[font:inherit] [color:inherit] [letter-spacing:inherit] bg-transparent border-0 rounded-md px-1.5 py-0.5 -mx-1.5 -my-0.5 max-sm:text-base transition-[background-color,box-shadow] duration-150 hover:duration-0 hover:bg-foreground/5 focus:outline-none focus:ring-2 focus:ring-primary/40 placeholder:text-foreground-muted not-focus:outline-1 not-focus:outline-warm-400 dark:not-focus:outline-neutral-600 aria-invalid:outline-danger";

const SHAPES = {
  text: "not-focus:outline-dashed block w-[calc(100%+0.75rem)]",
  fit: "not-focus:outline-dotted field-sizing-content min-w-24 max-w-full",
  number:
    "not-focus:outline-dashed field-sizing-content min-w-10 text-center tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
  textarea:
    "not-focus:outline-dashed block w-[calc(100%+0.75rem)] [@supports(field-sizing:content)]:resize-none field-sizing-content placeholder-shown:min-h-[3lh]",
  select: "not-focus:outline-dashed min-w-10 cursor-pointer",
} as const;

export type InplaceShape = keyof typeof SHAPES;

/**
 * Django's `inplace_look`: the look of a control dressed as the text it writes. Pass it as the
 * `className` of a `bare` `Input`, `Textarea` or `Select`. `unit` leaves room for `InplaceUnit`.
 */
export function inplaceLook(shape: InplaceShape, unit = false): string {
  return unit ? `${BASE} ${SHAPES[shape]} pr-[calc(0.375rem+1ch)]` : `${BASE} ${SHAPES[shape]}`;
}

/** Django's dropzone in place: a strip at the card's height while empty. */
export const INPLACE_DROPZONE_LOOK =
  "h-40 px-4 rounded-xl border border-dashed border-warm-400 dark:border-neutral-600 transition-colors duration-150 hover:duration-0 hover:bg-foreground/5 data-[state=image]:border-0 data-[state=image]:h-auto";

/** Django's `{% tessera_inplace … unit="+" %}`: a unit drawn inside the control's outline, after the value. */
export function InplaceUnit({ unit, children }: { unit: string; children: ReactNode }) {
  return (
    <span className="relative inline-flex">
      {children}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute right-0 top-1/2 -translate-y-1/2"
      >
        {unit}
      </span>
    </span>
  );
}
