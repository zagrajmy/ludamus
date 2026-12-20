import { router, usePage } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { TimeSlotForm as Slot } from "../../generated/TimeSlotForm";
import type { ShellProps } from "../../layouts/Shell";

import { checkOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout } from "../../layouts/Panel";
import { Button } from "../../tessera/Button";
import { FieldError, FieldScope, FormErrors } from "../../tessera/Field";
import { Input } from "../../tessera/Input";
import { Label } from "../../tessera/Label";

const INPUT =
  "w-full border border-border aria-invalid:border-danger rounded-lg px-4 py-2 focus:outline-none focus:ring-2 focus:ring-primary";
const LABEL = "block text-sm font-medium text-foreground-secondary mb-1";

/** Django's `panel/time-slot-edit.html`: one availability window's dates and times. */
export default function TimeSlotEdit({
  shell,
  chrome,
  form,
  zone,
}: {
  shell: ShellProps;
  chrome: Chrome;
  form: Slot;
  zone: string;
}) {
  const { t } = translator(shell.locale);
  const errors = (usePage().props.errors ?? {}) as Record<string, string | undefined>;
  const [busy, setBusy] = useState(false);
  const base = `/panel/event/${chrome.event.slug}/settings/availability`;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    router.post(`${base}/${form.id}/edit/`, Object.fromEntries(new FormData(event.currentTarget)), {
      preserveState: true,
      onStart: () => setBusy(true),
      onFinish: () => setBusy(false),
    });
  };
  const fields: [keyof Slot & string, string, string, "date" | "time"][] = [
    ["date", "date", t("Date"), "date"],
    ["endDate", "end_date", t("End Date"), "date"],
    ["startTime", "start_time", t("Start Time"), "time"],
    ["endTime", "end_time", t("End Time"), "time"],
  ];
  const actions = (
    <div className="flex items-center space-x-3">
      <Button href={`${base}/`} variant="secondary">
        {t("Cancel")}
      </Button>
      <Button form="time-slot-form" icon={checkOutline} disabled={busy}>
        {t("Save")}
      </Button>
    </div>
  );
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="settings"
      title={t("Edit availability window")}
      subtitle={`${chrome.event.name} · ${t("Event Settings")}`}
      actions={actions}
    >
      <div className="panel-bleed">
        <form id="time-slot-form" method="post" onSubmit={submit} className="max-w-2xl">
          <div className="card">
            <div className="card-body">
              <div className="flex items-center justify-between mb-6">
                <h3 className="text-lg font-semibold text-foreground">
                  {t("Availability window details")}
                </h3>
                <span className="text-xs text-foreground-muted">
                  {t("Timezone:")} {zone}
                </span>
              </div>
              <FormErrors errors={[errors.__all__]} />
              <div className="grid grid-cols-2 gap-4">
                {fields.map(([key, name, label, type]) => (
                  <FieldScope key={name} name={name} error={errors[name]}>
                    <div>
                      <Label bare className={LABEL}>
                        {label}
                      </Label>
                      <Input bare type={type} defaultValue={String(form[key])} className={INPUT} />
                      <FieldError bare className="mt-1 text-sm text-danger" />
                    </div>
                  </FieldScope>
                ))}
              </div>
            </div>
          </div>
        </form>
      </div>
    </PanelLayout>
  );
}
