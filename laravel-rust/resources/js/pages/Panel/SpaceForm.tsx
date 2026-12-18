import { router, usePage } from "@inertiajs/react";
import { type FormEvent, type ReactNode, useState } from "react";

import type { Choice } from "../../generated/Choice";
import type { SpaceFields as Fields } from "../../generated/SpaceFields";
import type { ShellProps } from "../../layouts/Shell";

import { CsrfField } from "../../components/CsrfField";
import { required } from "../../components/RequiredMark";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout } from "../../layouts/Panel";

type Errors = Record<string, string | undefined>;

const INPUT =
  "w-full px-3 py-2 rounded-lg border border-border aria-invalid:border-danger bg-bg-secondary text-foreground";
const LABEL = "block text-sm font-medium text-foreground-secondary mb-1";

function Field({
  name,
  label,
  help,
  error,
  children,
}: {
  name: string;
  label: ReactNode;
  help?: string;
  error: string | undefined;
  children: (props: {
    id: string;
    name: string;
    "aria-invalid": boolean | undefined;
    "aria-describedby": string | undefined;
    className: string;
  }) => ReactNode;
}) {
  const id = `id_${name}`;
  const describedBy =
    [help !== undefined ? `${id}_helptext` : "", error !== undefined ? `${id}_error` : ""]
      .filter(Boolean)
      .join(" ") || undefined;
  return (
    <div>
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      {children({
        id,
        name,
        "aria-invalid": error !== undefined || undefined,
        "aria-describedby": describedBy,
        className: INPUT,
      })}
      {help !== undefined && (
        <p id={`${id}_helptext`} className="text-xs text-foreground-muted mt-1">
          {help}
        </p>
      )}
      {error !== undefined && (
        <p id={`${id}_error`} className="text-xs mt-1 text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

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
  const { t } = translator(shell.locale);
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
            {errors[""] !== undefined && (
              <p role="alert" className="text-sm text-danger">
                {errors[""]}
              </p>
            )}
            <Field name="name" label={required(t, t("Name"))} error={errors.name}>
              {(props) => (
                <input type="text" required maxLength={255} defaultValue={fields.name} {...props} />
              )}
            </Field>
            <Field
              name="capacity"
              label={t("Capacity")}
              help={t(
                "Set the number of seats for a room that holds sessions, at any level. Leave empty for a space that only groups other spaces.",
              )}
              error={errors.capacity}
            >
              {(props) => <input type="number" min={1} defaultValue={fields.capacity} {...props} />}
            </Field>
            <Field
              name="location"
              label={t("Location")}
              help={t("Building address, room number, floor — structural details.")}
              error={errors.location}
            >
              {(props) => (
                <input type="text" maxLength={255} defaultValue={fields.location} {...props} />
              )}
            </Field>
            <Field name="description" label={t("Description")} error={errors.description}>
              {(props) => <textarea rows={3} defaultValue={fields.description} {...props} />}
            </Field>
            {parentChoices !== null && (
              <Field
                name="parent"
                label={t("Parent")}
                help={t("Move this space elsewhere, or choose Top level to flatten it.")}
                error={errors.parent}
              >
                {(props) => (
                  <select defaultValue={fields.parent} {...props}>
                    {parentChoices.map((choice) => (
                      <option key={choice.value} value={choice.value}>
                        {choice.label}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            )}
            <div className="flex justify-end gap-2 border-t border-border pt-4">
              <a href={venues} className="btn btn-secondary px-4 py-2 text-sm">
                <span className="btn-label">{t("Cancel")}</span>
              </a>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                <span className="btn-label">{t(editing ? "Save" : "Create space")}</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </PanelLayout>
  );
}
