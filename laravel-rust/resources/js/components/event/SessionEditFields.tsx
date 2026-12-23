import { useRef, useState } from "react";

import type { SessionEditForm } from "../../generated/SessionEditForm";

import { useT } from "../../i18n";
import { CoverHeadingField } from "../../tessera/CoverHeadingField";
import { DynamicField } from "../../tessera/DynamicField";
import { Field, FieldError, FieldScope, HelpText } from "../../tessera/Field";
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

function TextField({
  name,
  label,
  value,
  errors,
  type = "text",
  help,
}: {
  name: string;
  label: string;
  value: string;
  errors: EditErrors;
  type?: "text" | "email" | "number";
  help?: string;
}) {
  const error = errors[name];
  return (
    <FieldScope name={name} help={help} error={error}>
      <div>
        <Label look="legacy">{label}</Label>
        <Input
          look="legacy"
          type={type}
          defaultValue={value}
          min={type === "number" ? 0 : undefined}
        />
        <HelpText />
        <FieldError look="legacy" />
      </div>
    </FieldScope>
  );
}

/** Django's `event/parts/session-edit-form.html` fields: what a presenter may change. */
export function SessionEditFields({
  form,
  errors,
  dialogId,
  autoFocus,
}: {
  form: SessionEditForm;
  errors: EditErrors;
  /** The dialog the form stands in; none on the proposal's own page. */
  dialogId?: string;
  autoFocus: boolean;
}) {
  const { t, locale } = useT();
  const [coverCleared, setCoverCleared] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useWriteInChips(root);
  return (
    <div ref={root}>
      <CoverHeadingField
        title={{
          name: "title",
          label: t("Title"),
          value: form.title,
          error: errors.title,
        }}
        cover={{
          name: "cover_image",
          accept: COVER_ACCEPT,
          url: form.coverUrl ?? "",
          fileName: form.coverName,
          error: errors.cover_image,
          onPick: (picked) => setCoverCleared(picked.clear),
        }}
        dialogId={dialogId}
        autoFocus={autoFocus}
        designer={(className) => (
          <CoverDesignerLink
            inputId="id_cover_image"
            locale={locale}
            crop="card"
            t={t}
            className={className}
          />
        )}
      />
      {coverCleared && <HiddenInput name="cover_image-clear" value="on" />}
      <div className="space-y-5 px-6 pt-4 pb-5">
        <TextField
          name="facilitator_name"
          label={t("Presenter name")}
          value={form.facilitatorName}
          errors={errors}
        />
        <Field
          flush
          name="description"
          label={t("Description")}
          help={t("Supports Markdown formatting.")}
          error={errors.description}
        >
          <MarkdownTextarea defaultValue={form.description} published rows={5} />
        </Field>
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
              <Legend look="legacy">{t("Duration")}</Legend>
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
    </div>
  );
}
