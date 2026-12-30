import { router, usePage } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { Choice } from "../../generated/Choice";
import type { SpaceFields as Fields } from "../../generated/SpaceFields";
import type { ShellProps } from "../../layouts/Shell";

import { CsrfField } from "../../components/CsrfField";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout } from "../../layouts/Panel";
import { Button } from "../../tessera/Button";
import { Field, FormErrors } from "../../tessera/Field";
import { Input } from "../../tessera/Input";
import { Select } from "../../tessera/Select";
import { Textarea } from "../../tessera/Textarea";

type Errors = Record<string, string | undefined>;

/** Django's `panel/space-form.html`: a new space, at the top or inside another, or an edit. */
export default function SpaceForm({
  shell,
  chrome,
  fields,
  spaceId,
  parentName,
  parentChoices,
}: {
  shell: ShellProps;
  chrome: Chrome;
  fields: Fields;
  spaceId: number | null;
  parentName: string | null;
  parentChoices: Choice[] | null;
}) {
  const { t, tc } = translator(shell.locale);
  const errors = (usePage().props.errors ?? {}) as Errors;
  const [busy, setBusy] = useState(false);
  const venues = `/panel/event/${chrome.event.slug}/venues/`;
  const editing = spaceId !== null;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    router.post(window.location.pathname, Object.fromEntries(new FormData(event.currentTarget)), {
      preserveState: true,
      onStart: () => setBusy(true),
      onFinish: () => setBusy(false),
    });
  };
  const subtitle =
    parentName === null
      ? chrome.event.name
      : `${chrome.event.name} · ${t("inside %(name)s").replace("%(name)s", parentName)}`;
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="venues"
      title={t(editing ? "Edit space" : "New space")}
      subtitle={subtitle}
    >
      <div className="panel-bleed">
        <div className="card card-body max-w-xl">
          <form method="post" onSubmit={submit} className="space-y-4">
            <CsrfField />
            <FormErrors errors={[errors[""]]} />
            <Field name="name" label={tc("place", "Name")} error={errors.name} required>
              <Input maxLength={255} defaultValue={fields.name} />
            </Field>
            <Field
              name="capacity"
              label={t("Capacity")}
              help={t(
                "Set the number of seats for a room that holds sessions, at any level. Leave empty for a space that only groups other spaces.",
              )}
              error={errors.capacity}
            >
              <Input type="number" min={1} defaultValue={fields.capacity} />
            </Field>
            <Field
              name="location"
              label={t("Location")}
              help={t("Building address, room number, floor — structural details.")}
              error={errors.location}
            >
              <Input maxLength={255} defaultValue={fields.location} />
            </Field>
            <Field name="description" label={t("Description")} error={errors.description}>
              <Textarea rows={3} defaultValue={fields.description} />
            </Field>
            {parentChoices !== null && (
              <Field
                name="parent"
                label={t("Parent")}
                help={t("Move this space elsewhere, or choose Top level to flatten it.")}
                error={errors.parent}
              >
                <Select defaultValue={fields.parent} options={parentChoices} />
              </Field>
            )}
            <div className="flex justify-end gap-2 border-t border-border pt-4">
              <Button href={venues} variant="secondary">
                {t("Cancel")}
              </Button>
              <Button disabled={busy}>{t(editing ? "Save" : "Create space")}</Button>
            </div>
          </form>
        </div>
      </div>
    </PanelLayout>
  );
}
