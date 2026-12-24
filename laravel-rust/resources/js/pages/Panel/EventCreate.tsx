import { router, usePage } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { ShellProps } from "../../layouts/Shell";

import { translator } from "../../i18n";
import { PanelLayout, type SphereChrome } from "../../layouts/Panel";
import { Button } from "../../tessera/Button";
import { Field, FormErrors } from "../../tessera/Field";
import { Input } from "../../tessera/Input";
import { Select } from "../../tessera/Select";

type Errors = Record<string, string | undefined>;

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
            <FormErrors errors={[errors.__all__]} />
            <Field name="name" label={tc("place", "Name")} error={errors.name} required>
              <Input />
            </Field>
            <Field
              name="slug"
              label={t("Slug")}
              help={t("Part of the event's address. Leave empty to derive it from the name.")}
              error={errors.slug}
            >
              <Input />
            </Field>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-x-3 gap-y-4 *:mb-0!">
              <Field name="start_time" label={t("Start time")} error={errors.start_time} required>
                <Input type="datetime-local" />
              </Field>
              <Field name="end_time" label={t("End time")} error={errors.end_time} required>
                <Input type="datetime-local" />
              </Field>
            </div>
            {chrome.events.length > 0 && (
              <Field
                name="based_on"
                label={t("Based on")}
                help={t(
                  "Copies its venues, tracks with their managers, session and personal-data fields, categories, enrollment and discount rules, and settings. Dates move with the new start, proposal windows included. Sessions are not copied.",
                )}
                error={errors.based_on}
              >
                <Select defaultValue={chrome.events[0]?.id}>
                  <option value="">{t("No event, start empty")}</option>
                  {chrome.events.map((event) => (
                    <option key={event.id} value={event.id}>
                      {event.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <div className="flex justify-end gap-2 border-t border-border pt-4">
              <Button disabled={busy}>{t("Create event")}</Button>
            </div>
          </form>
        </div>
      </div>
    </PanelLayout>
  );
}
