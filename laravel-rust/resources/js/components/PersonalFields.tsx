import { useRef } from "react";

import type { PersonalField } from "../generated/PersonalField";

import { DynamicField } from "../tessera/DynamicField";
import { useWriteInChips } from "./WriteInChips";

/** A field with the refusal's message for it, when the page has one, in place of its own. */
export const withRefusal = (
  field: PersonalField,
  errors: Partial<Record<string, string>>,
): PersonalField => {
  const refused = errors[field.key];
  return refused === undefined ? field : { ...field, errors: [refused] };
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
