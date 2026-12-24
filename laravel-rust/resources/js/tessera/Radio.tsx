import type { ComponentProps, CSSProperties, ReactNode } from "react";

import { cx, look } from "./cx";
import { FieldError, FieldScope, HelpText } from "./Field";
import { errorId, helpId } from "./field-context";
import { HiddenInput } from "./Input";
import { Legend } from "./Label";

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
  toggle = false,
  describedBy,
  children,
}: {
  /** Django's `has_errors`: the group is `aria-invalid` and its boxes take the danger border. */
  invalid?: boolean;
  /** Django's `toggle`: a short row of `ChoiceButton`s, wrapped, rather than one option a row. */
  toggle?: boolean;
  describedBy?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cx("mt-2", toggle ? "flex flex-wrap gap-2" : "space-y-1")}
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

export type ChoiceFieldOption = { value: string; label: ReactNode };

/**
 * Django's `{% tessera_field %}` for a radio or checkbox group (`render_multi_choice_field`): a
 * `<fieldset>` named by its legend, the options (as `ChoiceButton`s with `toggle`), then the help
 * text and the error. A radio group with an answer picked marks no requirement, since it cannot be
 * left empty; a required radio group with one option is not asked (`_sole_choice_input`).
 */
export function ChoiceField({
  type,
  name,
  label,
  options,
  checked = [],
  toggle = false,
  required = false,
  help,
  error,
  className,
}: {
  type: "radio" | "checkbox";
  name: string;
  label: ReactNode;
  options: ChoiceFieldOption[];
  /** The values picked when the page loads. */
  checked?: readonly string[];
  toggle?: boolean;
  required?: boolean;
  help?: string;
  error?: string | undefined;
  /** Django's `extra_class`: page layout around the field. */
  className?: string;
}) {
  if (type === "radio" && required && options.length === 1) {
    return <HiddenInput name={name} value={options[0].value} />;
  }
  const answered = type === "radio" && options.some((option) => checked.includes(option.value));
  const id = `id_${name}`;
  const shown = error === undefined ? help : undefined;
  return (
    <FieldScope name={name} required={required} help={shown} error={error}>
      <div className={cx("flex gap-y-0.5 not-last:mb-4 flex-col", className)}>
        <fieldset>
          <Legend required={required && !answered}>{label}</Legend>
          <ChoiceList
            toggle={toggle}
            describedBy={error === undefined ? (shown && helpId(id)) || undefined : errorId(id)}
          >
            {options.map((option, at) => {
              const own = {
                id: `${id}_${at}`,
                name,
                value: option.value,
                defaultChecked: checked.includes(option.value),
              };
              return toggle ? (
                <ChoiceButton key={option.value} {...own} type={type}>
                  {option.label}
                </ChoiceButton>
              ) : (
                <ChoiceOption key={option.value} {...own} type={type}>
                  {option.label}
                </ChoiceOption>
              );
            })}
          </ChoiceList>
          <HelpText />
          <FieldError />
        </fieldset>
      </div>
    </FieldScope>
  );
}
