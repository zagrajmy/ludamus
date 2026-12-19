import { router, usePage } from "@inertiajs/react";
import { type ChangeEvent, type FormEvent, useState } from "react";

import type { EncounterEditing } from "../generated/EncounterEditing";
import type { EncounterFormValues } from "../generated/EncounterFormValues";

import { MarkdownTextarea } from "../components/MarkdownTextarea";
import { RequiredMark } from "../components/RequiredMark";
import { translator } from "../i18n";
import { Shell, type ShellProps, HEADER_TITLE } from "../layouts/Shell";
import { Dropzone, type Picked } from "../tessera/FileInput";

type Errors = Record<string, string | undefined>;

const LABEL = "block text-sm font-medium text-foreground-secondary mb-1";
const INPUT = (invalid: boolean) =>
  `w-full border ${invalid ? "border-danger" : "border-border"} rounded-lg px-4 py-2 bg-bg-secondary focus:outline-none focus:ring-2 focus:ring-primary`;

const REQUIRED = new Set(["title", "start_time"]);

function Field({
  name,
  label,
  errors,
  help,
  children,
}: {
  name: string;
  label: React.ReactNode;
  errors: Errors;
  help?: string;
  children: (describedBy: string | undefined, invalid: boolean) => React.ReactNode;
}) {
  const error = errors[name];
  const ids = [help ? `id_${name}_help` : "", error ? `id_${name}_errors` : ""].filter(Boolean);
  return (
    <div className="mb-4">
      <label htmlFor={`id_${name}`} className={LABEL}>
        {label}
      </label>
      {children(ids.length > 0 ? ids.join(" ") : undefined, error !== undefined)}
      {help && (
        <p id={`id_${name}_help`} className="text-xs mt-1 text-foreground-muted">
          {help}
        </p>
      )}
      {error && (
        <p id={`id_${name}_errors`} className="text-xs mt-1 text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * Django's `encounter/create.html` and `encounter/edit.html` with `_form.html`. An owner the
 * sphere's policy no longer lets create edits without the listing and invitee fields.
 */
/** Django's `encounter-form.ts`: an encounter with no end yet runs this long from its start. */
const DEFAULT_DURATION_HOURS = 3;

const pad = (value: number) => String(value).padStart(2, "0");

/** Django's `encounter-form.ts`: picking a start fills an empty end with start + 3 h. */
const fillEnd = (event: ChangeEvent<HTMLInputElement>) => {
  const start = event.currentTarget;
  const end = start.form?.elements.namedItem("end_time");
  if (!(end instanceof HTMLInputElement) || end.value || !start.value) return;
  const at = new Date(start.value);
  if (Number.isNaN(at.getTime())) return;
  at.setHours(at.getHours() + DEFAULT_DURATION_HOURS);
  end.value =
    `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}` +
    `T${pad(at.getHours())}:${pad(at.getMinutes())}`;
};

export default function EncounterCreate({
  shell,
  values,
  editing,
  canPublish,
}: {
  shell: ShellProps;
  values: EncounterFormValues;
  editing: EncounterEditing | null;
  canPublish: boolean;
}) {
  const { t } = translator(shell.locale);
  const errors = (usePage().props.errors ?? {}) as Errors;
  const [busy, setBusy] = useState(false);
  const [cover, setCover] = useState<Picked>({ file: null, clear: false });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData();
    for (const [name, value] of new FormData(event.currentTarget)) {
      if (typeof value === "string") data.set(name, value);
    }
    if (cover.file) data.set("header_image", cover.file);
    else if (cover.clear) data.set("header_image-clear", "on");
    router.post(editing?.action ?? "/encounters/create/", data, {
      forceFormData: true,
      preserveState: true,
      onStart: () => setBusy(true),
      onFinish: () => setBusy(false),
    });
  };
  const input = (
    name: string,
    value: string,
    type = "text",
    onChange?: (event: ChangeEvent<HTMLInputElement>) => void,
  ) => (
    <Field
      name={name}
      label={
        <>
          {{
            title: t("Title"),
            game: t("Game"),
            place: t("Place"),
            start_time: t("Start time"),
            end_time: t("End time"),
            max_participants: t("Max participants"),
          }[name] ?? name}
          {REQUIRED.has(name) && <RequiredMark t={t} />}
        </>
      }
      errors={errors}
    >
      {(describedBy, invalid) => (
        <input
          id={`id_${name}`}
          name={name}
          type={type}
          defaultValue={value}
          onChange={onChange}
          min={type === "number" ? 0 : undefined}
          required={REQUIRED.has(name)}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          className={INPUT(invalid)}
        />
      )}
    </Field>
  );
  return (
    <Shell
      shell={shell}
      header={
        <h1 className={HEADER_TITLE}>{editing ? t("Edit Encounter") : t("Create encounter")}</h1>
      }
    >
      <div className="w-full max-w-5xl mx-auto">
        <div className="card">
          <div className="card-body">
            <form method="post" onSubmit={submit} noValidate>
              <div className="flex max-md:flex-col gap-4 md:gap-x-6">
                <div className="flex-1">
                  {input("title", values.title)}
                  <div className="mb-4">
                    <p className={LABEL}>{t("Cover image")}</p>
                    <Dropzone
                      id="id_header_image"
                      name="header_image"
                      label={t("Cover image")}
                      accept="image/jpeg,image/png,image/webp,image/avif"
                      initialUrl={values.headerImageUrl}
                      initialName={values.headerImageName}
                      error={errors.header_image}
                      crop="top-and-bottom"
                      onPick={setCover}
                      t={t}
                    />
                    <p className="text-xs mt-1 text-foreground-muted">
                      {t(
                        "1920×1080 (16:9) works best. We crop the top and bottom, so keep the subject in the middle and leave text out. Max 8 MB. JPG, PNG, WebP, or AVIF.",
                      )}
                    </p>
                  </div>
                  <Field
                    name="description"
                    label={t("Description")}
                    errors={errors}
                    help={t("Supports Markdown formatting.")}
                  >
                    {(describedBy, invalid) => (
                      <MarkdownTextarea
                        id="id_description"
                        name="description"
                        defaultValue={values.description}
                        describedBy={describedBy}
                        invalid={invalid}
                        published
                      />
                    )}
                  </Field>
                  {canPublish && (
                    <Field
                      name="invitees"
                      label={t("Invite by email")}
                      errors={errors}
                      help={t(
                        "Separate addresses with commas or new lines. Each person gets a calendar invite and can accept it from their calendar.",
                      )}
                    >
                      {(describedBy, invalid) => (
                        <textarea
                          id="id_invitees"
                          name="invitees"
                          rows={3}
                          autoComplete="off"
                          spellCheck={false}
                          defaultValue={values.invitees}
                          aria-invalid={invalid || undefined}
                          aria-describedby={describedBy}
                          className={INPUT(invalid)}
                        />
                      )}
                    </Field>
                  )}
                </div>
                <div className="flex flex-col">
                  {input("game", values.game)}
                  {input("place", values.place)}
                  <div className="flex max-md:flex-col gap-2">
                    {input("start_time", values.startTime, "datetime-local", fillEnd)}
                    {input("end_time", values.endTime, "datetime-local")}
                  </div>
                  {input("max_participants", values.maxParticipants, "number")}
                  {canPublish && (
                    <div className="mb-4">
                      <label className="flex items-start gap-2 text-sm text-foreground">
                        <input
                          type="checkbox"
                          name="is_public"
                          defaultChecked={values.isPublic}
                          aria-describedby="id_is_public_help"
                          className="mt-0.5 size-4"
                        />
                        {t("Public encounter")}
                      </label>
                      <p id="id_is_public_help" className="text-xs mt-1 text-foreground-muted">
                        {t(
                          "Listed for everyone on the events page. Anyone with the link can always view it.",
                        )}
                      </p>
                    </div>
                  )}
                  <div className="mt-2 md:mt-auto md:ml-auto md:pt-4">
                    <button
                      type="submit"
                      className="btn btn-primary px-4 py-2 text-sm"
                      disabled={busy}
                    >
                      {editing ? t("Save changes") : t("Create encounter")}
                    </button>
                  </div>
                </div>
              </div>
            </form>
            {editing && (
              <div className="mt-6 pt-4 border-t border-border">
                <form
                  method="post"
                  action={editing.deleteAction}
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (globalThis.confirm(t("Are you sure you want to delete this encounter?"))) {
                      router.post(editing.deleteAction);
                    }
                  }}
                >
                  <button
                    type="submit"
                    className="text-xs text-foreground-secondary hover:text-danger transition-colors"
                  >
                    {t("Delete encounter")}
                  </button>
                </form>
              </div>
            )}
          </div>
        </div>
      </div>
    </Shell>
  );
}
