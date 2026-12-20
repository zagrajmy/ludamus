import { useRef } from "react";

import type { PersonalField } from "../generated/PersonalField";

import { useT } from "../i18n";
import { WriteInChips, useWriteInChips } from "./WriteInChips";

const control =
  "w-full border rounded-lg px-4 py-2 bg-bg-secondary focus:outline-none focus:ring-2 focus:ring-primary";

function Label({ field }: { field: PersonalField }) {
  return (
    <>
      <span>{field.name}</span>
      {field.question !== "" && field.question !== field.name && (
        <span className="block font-normal text-foreground-muted">{field.question}</span>
      )}
    </>
  );
}

function Errors({ id, errors }: { id: string; errors: string[] }) {
  if (errors.length === 0) return null;
  return (
    <ul id={id} className="mt-1 text-sm text-danger">
      {errors.map((message) => (
        <li key={message}>{message}</li>
      ))}
    </ul>
  );
}

function Control({
  field,
  invalid,
  describedBy,
}: {
  field: PersonalField;
  invalid?: true;
  describedBy?: string;
}) {
  const id = `id_${field.key}`;
  const border = invalid ? "border-danger" : "border-border";
  if (field.fieldType === "select" && field.isMultiple) {
    const picked = Array.isArray(field.value) ? field.value : [];
    return (
      <div className="space-y-1">
        {field.options.map((option) => (
          <label key={option.value} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              name={`${field.key}[]`}
              value={option.value}
              defaultChecked={picked.includes(option.value)}
              className="size-4"
            />
            {option.label}
          </label>
        ))}
      </div>
    );
  }
  if (field.fieldType === "select") {
    return (
      <select
        id={id}
        name={field.key}
        defaultValue={typeof field.value === "string" ? field.value : ""}
        aria-invalid={invalid}
        aria-describedby={describedBy}
        className={`${control} ${border}`}
      >
        <option value="">---------</option>
        {field.options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    );
  }
  return (
    <input
      type="text"
      id={id}
      name={field.key}
      defaultValue={typeof field.value === "string" ? field.value : ""}
      maxLength={field.maxLength > 0 ? field.maxLength : undefined}
      aria-invalid={invalid}
      aria-describedby={describedBy}
      className={`${control} ${border}`}
    />
  );
}

/** Django's `_personal_data_fields.html`: the event's personal-data questions, none required. */
export function PersonalFields({
  fields,
  errors,
  customLabel,
}: {
  fields: PersonalField[];
  // The refusal's messages by form name, which the page passes from Inertia's errors.
  errors: Partial<Record<string, string>>;
  customLabel: (question: string) => string;
}) {
  const translate = useT();
  const root = useRef<HTMLDivElement>(null);
  useWriteInChips(root);
  return (
    <div className="space-y-6" ref={root}>
      {fields.map((field) => {
        const errorId = `${field.key}_errors`;
        const refused = errors[field.key];
        const messages = refused === undefined ? field.errors : [refused];
        const invalid = messages.length > 0 ? true : undefined;
        const describedBy = invalid ? errorId : undefined;
        if (field.fieldType === "checkbox") {
          return (
            <div key={field.key}>
              <label className="inline-flex items-center gap-2 cursor-pointer text-sm font-medium text-foreground-secondary">
                <input
                  type="checkbox"
                  name={field.key}
                  defaultChecked={field.value === true}
                  className="size-4"
                />
                <span>
                  <Label field={field} />
                </span>
              </label>
              <Errors id={errorId} errors={messages} />
            </div>
          );
        }
        const custom =
          field.offersCustom &&
          (field.isMultiple ? (
            <WriteInChips
              t={translate}
              field={{
                key: field.key,
                value: field.customValue,
                maxLength: field.maxLength,
                label: customLabel(field.question || field.name),
                errors: [],
                describedBy: undefined,
                className: `${control} border-border mt-2`,
              }}
            />
          ) : (
            <input
              type="text"
              name={`${field.key}_custom`}
              defaultValue={field.customValue}
              placeholder={translate.t("Or type a custom value")}
              aria-label={customLabel(field.question || field.name)}
              maxLength={field.maxLength > 0 ? field.maxLength : undefined}
              className={`${control} border-border mt-2`}
            />
          ));
        if (field.fieldType === "select" && field.isMultiple) {
          return (
            <fieldset key={field.key} aria-describedby={describedBy}>
              <legend className="block text-sm font-medium text-foreground-secondary mb-1">
                <Label field={field} />
              </legend>
              <Control field={field} />
              {custom}
              <Errors id={errorId} errors={messages} />
            </fieldset>
          );
        }
        return (
          <div key={field.key}>
            <label
              htmlFor={`id_${field.key}`}
              className="block text-sm font-medium text-foreground-secondary mb-1"
            >
              <Label field={field} />
            </label>
            <Control field={field} invalid={invalid} describedBy={describedBy} />
            {custom}
            {field.helpText !== "" && (
              <p className="mt-1 text-xs text-foreground-muted">{field.helpText}</p>
            )}
            <Errors id={errorId} errors={messages} />
          </div>
        );
      })}
    </div>
  );
}
