import { useRef, useState } from "react";

import type { SessionEditForm } from "../../generated/SessionEditForm";

import { useT } from "../../i18n";
import { DynamicField } from "../../tessera/DynamicField";
import { Field, FieldError, FieldScope, HelpText } from "../../tessera/Field";
import { FileField } from "../../tessera/FileInput";
import { HiddenInput, Input } from "../../tessera/Input";
import { Label, Legend } from "../../tessera/Label";
import { Stepper } from "../../tessera/Stepper";
import { CoverDesignerLink } from "../CoverDesignerLink";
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

// NOTE: Django's `session-edit-form.html` writes these fields by hand, so their classes are the look.
const labelClass = "block text-sm font-medium text-foreground-secondary mb-1";
const inputClass = (invalid: boolean) =>
  `w-full border ${invalid ? "border-danger" : "border-border"} rounded-lg px-4 py-2 focus:outline-none focus:ring-2 focus:ring-primary`;
const errorClass = "mt-1 text-sm text-danger";

function TextField({
  name,
  label,
  value,
  errors,
  type = "text",
  autoFocus = false,
  help,
}: {
  name: string;
  label: string;
  value: string;
  errors: EditErrors;
  type?: "text" | "email" | "number";
  autoFocus?: boolean;
  help?: string;
}) {
  const error = errors[name];
  return (
    <FieldScope name={name} help={help} error={error}>
      <div>
        <Label bare className={labelClass}>
          {label}
        </Label>
        <Input
          bare
          type={type}
          defaultValue={value}
          autoFocus={autoFocus}
          min={type === "number" ? 0 : undefined}
          className={inputClass(error !== undefined)}
        />
        <HelpText bare className="mt-1 text-xs text-foreground-muted" />
        <FieldError bare className={errorClass} />
      </div>
    </FieldScope>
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
  const { t, locale } = useT();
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
        <FileField
          name="cover_image"
          label={t("Cover image")}
          accept={COVER_ACCEPT}
          initialUrl={form.coverUrl ?? ""}
          initialName={form.coverName}
          error={errors.cover_image}
          crop="card"
          help={t(
            "1280×720 (16:9) works best. Cards and shared links show roughly the middle 60% of its height, so keep what matters inside the dashed frame. Max 8 MB. JPG, PNG, WebP, or AVIF.",
          )}
          designer={
            <CoverDesignerLink inputId="id_cover_image" locale={locale} crop="card" t={t} />
          }
          onPick={(picked) => setCoverCleared(picked.clear)}
        />
        {coverCleared && <HiddenInput name="cover_image-clear" value="on" />}
      </div>
      <TextField
        name="facilitator_name"
        label={t("Presenter name")}
        value={form.facilitatorName}
        errors={errors}
      />
      <div>
        <Field
          name="description"
          label={t("Description")}
          help={t("Supports Markdown formatting.")}
          error={errors.description}
        >
          <MarkdownTextarea defaultValue={form.description} published rows={5} />
        </Field>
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
          label={t("Participants Limit")}
          help={t("Empty or 0 = no enrollment")}
          value={form.participantsLimit}
          errors={errors}
        />
        <TextField
          name="min_age"
          type="number"
          label={t("Minimum Age")}
          value={form.minAge}
          errors={errors}
        />
      </div>
      <div>
        <div className="group">
          <fieldset>
            <Legend bare className={labelClass}>
              {t("Duration")}
            </Legend>
            <div className="flex items-end gap-3">
              <FieldScope name="duration_hours" error={errors.duration_hours}>
                <div className="flex flex-col gap-1">
                  <Label>{t("Hours")}</Label>
                  <Stepper label={t("Hours")} initial={form.durationHours} max={form.maxHours} />
                </div>
              </FieldScope>
              <FieldScope name="duration_minutes" error={errors.duration_minutes}>
                <div className="flex flex-col gap-1">
                  <Label>{t("Minutes")}</Label>
                  <Stepper
                    label={t("Minutes")}
                    initial={form.durationMinutes}
                    max={form.maxMinutes}
                  />
                </div>
              </FieldScope>
            </div>
            <FieldScope name="duration_hours" error={errors.duration_hours}>
              <FieldError announce />
            </FieldScope>
            <FieldScope name="duration_minutes" error={errors.duration_minutes}>
              <FieldError announce />
            </FieldScope>
          </fieldset>
        </div>
      </div>
      {form.fields.length > 0 && <HiddenInput name="session_fields_submitted" value="1" />}
      {form.fields.map((field) => (
        <DynamicField key={field.key} field={withRefusal(field, errors)} />
      ))}
    </div>
  );
}
