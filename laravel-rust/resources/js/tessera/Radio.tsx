import type { ComponentProps, CSSProperties, ReactNode } from "react";

import { cx, look } from "./cx";

type RadioProps = Omit<ComponentProps<"input">, "type"> & {
  /** The page's own classes are the look: its Django template writes this radio by hand. */
  bare?: boolean;
};

/**
 * Django's `{% radio %}`: one option of a radio group, labelled by its children. Without
 * children it is the bare `<input>`, for a caller that draws the label around it.
 *
 * NOTE: the native element, not `@ui-sdk/react/radio`, for the reason `Checkbox` gives.
 */
export function Radio({ className, bare, children, ...rest }: RadioProps) {
  const input = (
    <input
      {...rest}
      type="radio"
      className={look(
        "w-4 h-4 border-border accent-primary focus:ring-2 focus:ring-offset-2",
        className,
        bare,
      )}
    />
  );
  if (children === undefined) {
    return input;
  }
  return (
    <label className="flex items-center gap-2 text-sm text-foreground cursor-pointer">
      {input}
      <span>{children}</span>
    </label>
  );
}

const COLOR =
  "relative cursor-pointer ring-1 ring-inset ring-black/15 has-checked:outline-2 has-checked:outline-offset-2 has-checked:outline-foreground has-focus-visible:ring-[3px] has-focus-visible:ring-primary";
const SHAPES = {
  round: `${COLOR} size-8 shrink-0 rounded-full`,
  square: `${COLOR} aspect-square rounded`,
  word: "relative inline-flex h-8 cursor-pointer select-none items-center rounded-lg bg-bg-tertiary px-3 text-sm font-medium text-foreground transition-colors duration-150 hover:bg-border has-checked:bg-primary-light has-checked:text-primary has-focus-visible:ring-2 has-focus-visible:ring-primary/50 has-focus-visible:ring-offset-2",
} as const;

/**
 * Django's `{% tessera_swatch %}`: one radio choice drawn as a colour, or as a short word.
 * Swatches of one `name` form a group; the page wraps them in a `role="radiogroup"` with a
 * label. A colour is named by `label` (also its tooltip); a `word` shows `label` itself.
 */
export function Swatch({
  label,
  shape = "round",
  color,
  style,
  className,
  ...rest
}: Omit<ComponentProps<"input">, "type" | "style"> & {
  label: string;
  shape?: keyof typeof SHAPES;
  color?: string;
  style?: CSSProperties;
}) {
  const word = shape === "word";
  return (
    <label
      className={cx(SHAPES[shape], className)}
      title={word ? undefined : label}
      style={color ? { backgroundColor: color, ...style } : style}
    >
      <input
        {...rest}
        type="radio"
        aria-label={word ? undefined : label}
        className="absolute inset-0 cursor-pointer opacity-0"
      />
      {word ? label : null}
    </label>
  );
}

/**
 * Django's `components/choice-group.html` drawn as buttons (`toggle`): a short row of radio or
 * checkbox options, each a filled label over its hidden input.
 */
export function ChoiceButton({
  type,
  children,
  ...rest
}: Omit<ComponentProps<"input">, "type" | "className"> & {
  type: "radio" | "checkbox";
  children: ReactNode;
}) {
  return (
    <label className="relative inline-flex items-center px-3 py-2 rounded-lg bg-bg-tertiary text-sm font-medium text-foreground whitespace-nowrap cursor-pointer select-none transition-colors duration-150 hover:bg-border has-checked:bg-primary-light has-checked:text-primary has-focus-visible:ring-2 has-focus-visible:ring-primary/50 has-focus-visible:ring-offset-2">
      <input {...rest} type={type} className="absolute inset-0 opacity-0 cursor-pointer" />
      <span>{children}</span>
    </label>
  );
}

/**
 * Django's `components/choice-group.html` as a plain list: one radio or checkbox per row, each
 * labelled by its text. The `<fieldset>` around it names the group with a `Legend`.
 */
export function ChoiceList({
  invalid = false,
  describedBy,
  children,
}: {
  /** Django's `has_errors`: the group is `aria-invalid` and its boxes take the danger border. */
  invalid?: boolean;
  describedBy?: string;
  children: ReactNode;
}) {
  return (
    <div
      className="mt-2 space-y-1"
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
    >
      {children}
    </div>
  );
}

/** One row of a `ChoiceList`: the box, then its label. */
export function ChoiceOption({
  type,
  invalid = false,
  children,
  ...rest
}: Omit<ComponentProps<"input">, "type" | "className"> & {
  type: "radio" | "checkbox";
  invalid?: boolean;
  children: ReactNode;
}) {
  return (
    <label className="flex items-center cursor-pointer">
      <input
        {...rest}
        type={type}
        className={cx(
          "w-4 h-4 rounded border",
          invalid ? "border-danger" : "border-border",
          "accent-primary focus:ring-1 focus:ring-offset-0",
        )}
      />
      <span className="ml-2 text-sm text-foreground">{children}</span>
    </label>
  );
}
