import { router, usePage } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { TimeSlotForm as Slot } from "../../generated/TimeSlotForm";
import type { ShellProps } from "../../layouts/Shell";

import { Icon } from "../../components/Icon";
import { checkOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout } from "../../layouts/Panel";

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
      <a href={`${base}/`} className="btn btn-secondary px-4 py-2 text-sm">
        <span className="btn-label">{t("Cancel")}</span>
      </a>
      <button
        type="submit"
        form="time-slot-form"
        className="btn btn-primary px-4 py-2 text-sm"
        disabled={busy}
      >
        <Icon icon={checkOutline} className="w-4 h-4" />
        <span className="btn-label">{t("Save")}</span>
      </button>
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
              {errors.__all__ !== undefined && (
                <p role="alert" className="mb-4 text-sm text-danger">
                  {errors.__all__}
                </p>
              )}
              <div className="grid grid-cols-2 gap-4">
                {fields.map(([key, name, label, type]) => (
                  <div key={name}>
                    <label className={LABEL} htmlFor={`id_${name}`}>
                      {label}
                    </label>
                    <input
                      type={type}
                      name={name}
                      id={`id_${name}`}
                      defaultValue={String(form[key])}
                      aria-invalid={errors[name] !== undefined}
                      aria-describedby={errors[name] !== undefined ? `id_${name}_error` : undefined}
                      className={INPUT}
                    />
                    {errors[name] !== undefined && (
                      <p id={`id_${name}_error`} className="mt-1 text-sm text-danger">
                        {errors[name]}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </form>
      </div>
    </PanelLayout>
  );
}
