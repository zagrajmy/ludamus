import { router, usePage } from "@inertiajs/react";
import { type FormEvent, type ReactNode, useState } from "react";

import type { ShellProps } from "../../layouts/Shell";

import { required } from "../../components/RequiredMark";
import { translator } from "../../i18n";
import { PanelLayout, type SphereChrome } from "../../layouts/Panel";

type Errors = Record<string, string | undefined>;

const INPUT =
  "w-full border border-border rounded-lg px-4 py-2 focus:outline-none focus:ring-2 focus:ring-primary";
const LABEL = "block text-sm font-medium text-foreground-secondary mb-1";

function Field({
  name,
  label,
  type,
  help,
  error,
  required,
}: {
  name: string;
  label: ReactNode;
  type: "text" | "datetime-local";
  help?: string;
  error: string | undefined;
  required?: boolean;
}) {
  const id = `id_${name}`;
  const describedBy =
    [help !== undefined ? `${id}_help` : "", error !== undefined ? `${id}_error` : ""]
      .filter(Boolean)
      .join(" ") || undefined;
  return (
    <div>
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      <input
        id={id}
        name={name}
        type={type}
        required={required}
        aria-invalid={error !== undefined}
        aria-describedby={describedBy}
        className={INPUT}
      />
      {help !== undefined && (
        <p id={`${id}_help`} className="text-xs text-foreground-muted mt-1">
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

/** Django's `panel/event-create.html`: a sphere's next event, the first one included. */
export default function EventCreate({
  shell,
  chrome,
}: {
  shell: ShellProps;
  chrome: SphereChrome;
}) {
  const { t, tc } = translator(shell.locale);
  const errors = (usePage().props.errors ?? {}) as Errors;
  const [busy, setBusy] = useState(false);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    router.post("/panel/events/new/", Object.fromEntries(new FormData(event.currentTarget)), {
      preserveState: true,
      onStart: () => setBusy(true),
      onFinish: () => setBusy(false),
    });
  };
  return (
    <PanelLayout
      shell={shell}
      // NOTE: Django renders this page without a current event: the sidebar offers the picker only.
      chrome={{ ...chrome, event: null, eventStatus: null }}
      active="event-create"
      title={t("New event")}
      subtitle=""
    >
      <div className="panel-bleed">
        <div className="card card-body max-w-xl">
          {chrome.events.length === 0 && (
            <p className="mb-4 text-sm text-foreground-muted">
              {t("This sphere has no events yet. Create the first one to open the panel.")}
            </p>
          )}
          <form onSubmit={submit} className="space-y-4">
            <Field
              name="name"
              label={required(t, tc("place", "Name"))}
              type="text"
              error={errors.name}
              required
            />
            <Field
              name="slug"
              label={t("Slug")}
              type="text"
              help={t("Part of the event's address. Leave empty to derive it from the name.")}
              error={errors.slug}
            />
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-x-3 gap-y-4">
              <Field
                name="start_time"
                label={required(t, t("Start time"))}
                type="datetime-local"
                error={errors.start_time}
                required
              />
              <Field
                name="end_time"
                label={required(t, t("End time"))}
                type="datetime-local"
                error={errors.end_time}
                required
              />
            </div>
            {chrome.events.length > 0 && (
              <div>
                <label htmlFor="id_based_on" className={LABEL}>
                  {t("Based on")}
                </label>
                <select
                  id="id_based_on"
                  name="based_on"
                  defaultValue={chrome.events[0]?.id}
                  aria-invalid={errors.based_on !== undefined}
                  aria-describedby={
                    errors.based_on !== undefined
                      ? "id_based_on_help id_based_on_error"
                      : "id_based_on_help"
                  }
                  className={INPUT}
                >
                  <option value="">{t("No event, start empty")}</option>
                  {chrome.events.map((event) => (
                    <option key={event.id} value={event.id}>
                      {event.name}
                    </option>
                  ))}
                </select>
                <p id="id_based_on_help" className="text-xs text-foreground-muted mt-1">
                  {t(
                    "Copies its venues, tracks with their managers, session and personal-data fields, categories, enrollment and discount rules, and settings. Dates move with the new start, proposal windows included. Sessions are not copied.",
                  )}
                </p>
                {errors.based_on !== undefined && (
                  <p id="id_based_on_error" className="text-xs mt-1 text-danger">
                    {errors.based_on}
                  </p>
                )}
              </div>
            )}
            <div className="flex justify-end gap-2 border-t border-border pt-4">
              <button type="submit" className="btn btn-primary px-4 py-2 text-sm" disabled={busy}>
                <span className="btn-label">{t("Create event")}</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </PanelLayout>
  );
}
