export type ClassValue = string | false | null | undefined;

/** Django's `clsx`: the truthy class names, joined. */
export function cx(...parts: ClassValue[]): string {
  return parts.filter(Boolean).join(" ");
}

/**
 * The look of a control: Tessera's own, with `className` appended for page layout
 * (`extra_class`), or `className` alone when `bare`.
 *
 * `bare` is for a page whose Django template hand-rolls the control: the classes it wrote
 * are the look, so the two servers still paint the same pixels.
 */
export function look(tessera: string, className: string | undefined, bare: boolean | undefined) {
  return (bare ? className : cx(tessera, className)) || undefined;
}
