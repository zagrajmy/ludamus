import { createContext, useContext } from "react";

/** What a `Field` tells the control, label, help text and error inside it. */
export type FieldWiring = {
  /** The control's id: Django's `id_<name>` unless the field names another. */
  id: string;
  name: string;
  required: boolean;
  disabled: boolean;
  help: string | undefined;
  error: string | undefined;
};

export const FieldContext = createContext<FieldWiring | null>(null);

export const helpId = (id: string) => `${id}_help`;
export const errorId = (id: string) => `${id}_error`;

type Described = { "aria-describedby"?: string | undefined; "aria-invalid"?: unknown };

/**
 * The attributes a control takes from the field around it: its id and name, `required`,
 * `aria-invalid` while the field has an error, and `aria-describedby` naming the help text and
 * the error that are on the page, each id once. What the caller passes wins.
 */
export function useControl<
  Props extends Described & {
    id?: string | undefined;
    name?: string | undefined;
    required?: boolean | undefined;
    disabled?: boolean | undefined;
  },
>(props: Props): Props {
  const field = useContext(FieldContext);
  if (!field) {
    return props;
  }
  const described = [
    ...new Set(
      [
        ...(props["aria-describedby"]?.split(/\s+/) ?? []),
        field.help !== undefined ? helpId(field.id) : "",
        field.error !== undefined ? errorId(field.id) : "",
      ].filter(Boolean),
    ),
  ].join(" ");
  return {
    ...props,
    id: props.id ?? field.id,
    name: props.name ?? field.name,
    required: props.required ?? (field.required || undefined),
    disabled: props.disabled ?? (field.disabled || undefined),
    "aria-invalid": props["aria-invalid"] ?? (field.error !== undefined || undefined),
    "aria-describedby": described || undefined,
  };
}
