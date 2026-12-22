import { useRef } from "react";

import type { PersonalField } from "../generated/PersonalField";

import { DynamicField } from "../tessera/DynamicField";
import { useWriteInChips } from "./WriteInChips";

/**
 * A field with the refusal's messages for it, when the page has them, in place of its own: the
 * control's under its name, a refused write-in's under `<name>_custom`, shown beside that input.
 */
export const withRefusal = (
  field: PersonalField,
  errors: Partial<Record<string, string>>,
): PersonalField => {
  const refused = errors[field.key];
  const custom = errors[`${field.key}_custom`];
  return {
    ...field,
    errors: refused === undefined ? field.errors : [refused],
    customErrors: custom === undefined ? field.customErrors : [custom],
  };
};

/** Django's `panel/_personal_data_fields.html`: the event's personal-data questions, none required. */
export function PersonalFields({
  fields,
  errors,
}: {
  fields: PersonalField[];
  // The refusal's messages by form name, which the page passes from Inertia's errors.
  errors: Partial<Record<string, string>>;
}) {
  const root = useRef<HTMLDivElement>(null);
  useWriteInChips(root);
  return (
    <div className="space-y-6" ref={root}>
      {fields.map((field) => (
        <DynamicField key={field.key} field={withRefusal(field, errors)} />
      ))}
    </div>
  );
}
