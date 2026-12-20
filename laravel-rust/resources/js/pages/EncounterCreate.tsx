import { router, usePage } from "@inertiajs/react";
import { type ChangeEvent, type FormEvent, useState } from "react";

import type { EncounterEditing } from "../generated/EncounterEditing";
import type { EncounterFormValues } from "../generated/EncounterFormValues";

import { MarkdownTextarea } from "../components/MarkdownTextarea";
import { translator } from "../i18n";
import { Shell, type ShellProps, HEADER_TITLE } from "../layouts/Shell";
import { Button, Pressable } from "../tessera/Button";
import { Checkbox } from "../tessera/Checkbox";
import { Field, FieldScope, HelpText } from "../tessera/Field";
import { Dropzone, type Picked } from "../tessera/FileInput";
import { Input } from "../tessera/Input";
import { Textarea } from "../tessera/Textarea";

type Errors = Record<string, string | undefined>;

const LABEL = "block text-sm font-medium text-foreground-secondary mb-1";
const REQUIRED = new Set(["title", "start_time"]);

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
  const labels: Record<string, string> = {
    title: t("Title"),
    game: t("Game"),
    place: t("Place"),
    start_time: t("Start time"),
    end_time: t("End time"),
    max_participants: t("Max participants"),
  };
  const input = (
    name: string,
    value: string,
    type: "text" | "datetime-local" | "number" = "text",
    onChange?: (event: ChangeEvent<HTMLInputElement>) => void,
  ) => (
    <Field
      name={name}
      label={labels[name] ?? name}
      error={errors[name]}
      required={REQUIRED.has(name)}
    >
      <Input
        type={type}
        defaultValue={value}
        onChange={onChange}
        min={type === "number" ? 0 : undefined}
      />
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
                    error={errors.description}
                    help={t("Supports Markdown formatting.")}
                  >
                    <MarkdownTextarea
                      id="id_description"
                      name="description"
                      defaultValue={values.description}
                      published
                    />
                  </Field>
                  {canPublish && (
                    <Field
                      name="invitees"
                      label={t("Invite by email")}
                      error={errors.invitees}
                      help={t(
                        "Separate addresses with commas or new lines. Each person gets a calendar invite and can accept it from their calendar.",
                      )}
                    >
                      <Textarea
                        rows={3}
                        autoComplete="off"
                        spellCheck={false}
                        defaultValue={values.invitees}
                      />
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
                      <FieldScope
                        name="is_public"
                        help={t(
                          "Listed for everyone on the events page. Anyone with the link can always view it.",
                        )}
                      >
                        <Checkbox label={t("Public encounter")} defaultChecked={values.isPublic} />
                        <HelpText bare className="text-xs mt-1 text-foreground-muted" />
                      </FieldScope>
                    </div>
                  )}
                  <div className="mt-2 md:mt-auto md:ml-auto md:pt-4">
                    <Button fullWidthMobile={false} disabled={busy}>
                      {editing ? t("Save changes") : t("Create encounter")}
                    </Button>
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
                  <Pressable
                    type="submit"
                    className="text-xs text-foreground-secondary hover:text-danger transition-colors"
                  >
                    {t("Delete encounter")}
                  </Pressable>
                </form>
              </div>
            )}
          </div>
        </div>
      </div>
    </Shell>
  );
}
