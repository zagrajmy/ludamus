import { useRef, useState } from "react";

import type { SessionEditForm } from "../../generated/SessionEditForm";

import { useT } from "../../i18n";
import { DynamicField } from "../../tessera/DynamicField";
import { Dropzone } from "../../tessera/FileInput";
import { MarkdownTextarea } from "../MarkdownTextarea";
import { withRefusal } from "../PersonalFields";
import { useWriteInChips } from "../WriteInChips";

export type { SessionEditForm };
export type EditErrors = Record<string, string | undefined>;

/** The form's fields to post; an empty file field would read as an upload that failed. */
export const editBody = (form: HTMLFormElement): FormData => {
  const body = new FormData(form);
  const cover = body.get("cover_image");
  if (cover instanceof File && cover.name === "") body.delete("cover_image");
  return body;
};

const COVER_ACCEPT = "image/jpeg,image/png,image/webp,image/avif";

const labelClass = "block text-sm font-medium text-foreground-secondary mb-1";
const inputClass = (invalid: boolean) =>
  `w-full border ${invalid ? "border-danger" : "border-border"} rounded-lg px-4 py-2 bg-bg-secondary focus:outline-none focus:ring-2 focus:ring-primary`;

function FieldError({ name, errors }: { name: string; errors: EditErrors }) {
  const message = errors[name];
  return message === undefined ? null : (
    <p id={`id_${name}_errors`} className="mt-1 text-sm text-danger">
      {message}
    </p>
  );
}

function TextField({
  name,
  label,
  value,
  errors,
  type = "text",
  autoFocus = false,
  help,
  min,
  max,
}: {
  name: string;
  label: string;
  value: string;
  errors: EditErrors;
  type?: "text" | "email" | "number";
  autoFocus?: boolean;
  help?: string;
  min?: number;
  max?: number;
}) {
  const invalid = errors[name] !== undefined;
  const described = [help ? `id_${name}_help` : "", invalid ? `id_${name}_errors` : ""]
    .filter(Boolean)
    .join(" ");
  return (
    <div>
      <label className={labelClass} htmlFor={`id_${name}`}>
        {label}
      </label>
      <input
        type={type}
        name={name}
        id={`id_${name}`}
        defaultValue={value}
        autoFocus={autoFocus}
        min={min}
        max={max}
        aria-invalid={invalid || undefined}
        aria-describedby={described === "" ? undefined : described}
        className={inputClass(invalid)}
      />
      {help && (
        <p id={`id_${name}_help`} className="mt-1 text-xs text-foreground-muted">
          {help}
        </p>
      )}
      <FieldError name={name} errors={errors} />
    </div>
  );
}

/** Django's `event/parts/session-edit-form.html` fields: what a presenter may change. */
export function SessionEditFields({
  form,
  errors,
  autoFocus,
}: {
  form: SessionEditForm;
  errors: EditErrors;
  autoFocus: boolean;
}) {
  const { t } = useT();
  const [coverCleared, setCoverCleared] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useWriteInChips(root);
  return (
    <div className="space-y-5" ref={root}>
      <TextField
        name="title"
        label={t("Title")}
        value={form.title}
        errors={errors}
        autoFocus={autoFocus}
      />
      <div>
        <span className={labelClass}>{t("Cover image")}</span>
        <Dropzone
          id="id_cover_image"
          name="cover_image"
          label={t("Cover image")}
          accept={COVER_ACCEPT}
          initialUrl={form.coverUrl ?? ""}
          initialName={form.coverName}
          error={errors.cover_image}
          crop="card"
          onPick={(picked) => setCoverCleared(picked.clear)}
          t={t}
        />
        {coverCleared && <input type="hidden" name="cover_image-clear" value="on" />}
      </div>
      <TextField
        name="facilitator_name"
        label={t("Presenter name")}
        value={form.facilitatorName}
        errors={errors}
      />
      <div>
        <label className={labelClass} htmlFor="id_description">
          {t("Description")}
        </label>
        <MarkdownTextarea
          id="id_description"
          name="description"
          defaultValue={form.description}
          published
          rows={5}
          describedBy="id_description_help"
          invalid={errors.description !== undefined}
        />
        <p id="id_description_help" className="mt-1 text-xs text-foreground-muted">
          {t("Supports Markdown formatting.")}
        </p>
        <FieldError name="description" errors={errors} />
      </div>
      <TextField
        name="contact_email"
        type="email"
        label={t("Contact Email")}
        value={form.contactEmail}
        errors={errors}
      />
      <div className="grid grid-cols-2 gap-4">
        <TextField
          name="participants_limit"
          type="number"
          min={0}
          label={t("Participants Limit")}
          help={t("Empty or 0 = no enrollment")}
          value={form.participantsLimit}
          errors={errors}
        />
        <TextField
          name="min_age"
          type="number"
          min={0}
          label={t("Minimum Age")}
          value={form.minAge}
          errors={errors}
        />
      </div>
      <fieldset>
        <legend className={labelClass}>{t("Duration")}</legend>
        <div className="grid grid-cols-2 gap-4">
          <TextField
            name="duration_hours"
            type="number"
            min={0}
            max={form.maxHours}
            label={t("Hours")}
            value={form.durationHours}
            errors={errors}
          />
          <TextField
            name="duration_minutes"
            type="number"
            min={0}
            max={form.maxMinutes}
            label={t("Minutes")}
            value={form.durationMinutes}
            errors={errors}
          />
        </div>
      </fieldset>
      {form.fields.length > 0 && (
        <>
          <input type="hidden" name="session_fields_submitted" value="1" />
          {form.fields.map((field) => (
            <DynamicField key={field.key} field={withRefusal(field, errors)} />
          ))}
        </>
      )}
    </div>
  );
}
