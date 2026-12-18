import { router, usePage } from "@inertiajs/react";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";

import type { TimeSlotDay as Day } from "../../generated/TimeSlotDay";
import type { TimeSlotEntry as Entry } from "../../generated/TimeSlotEntry";
import type { TimeSlotPages as Pages } from "../../generated/TimeSlotPages";
import type { ShellProps } from "../../layouts/Shell";

import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Icon } from "../../components/Icon";
import { chevronLeftMini, chevronRightMini, plusOutline } from "../../components/icons";
import { required } from "../../components/RequiredMark";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout, TabShell, settingsTabs } from "../../layouts/Panel";

type Errors = Record<string, string | undefined>;

const INPUT =
  "w-full border border-border aria-invalid:border-danger rounded-lg px-4 py-2 focus:outline-none focus:ring-2 focus:ring-primary";
const LABEL = "block text-sm font-medium text-foreground-secondary mb-1";
const PAGER =
  "px-3 py-1.5 text-sm border border-border text-foreground-secondary rounded-lg hover:bg-bg-tertiary transition flex items-center";
const MARKER =
  "flex items-center justify-center p-3 rounded-lg border border-dashed border-border bg-bg-tertiary/50";

function Input({
  name,
  label,
  type,
  value,
  error,
}: {
  name: string;
  label: ReactNode;
  type: "date" | "time";
  value?: string;
  error: string | undefined;
}) {
  const id = `new_time_slot_${name}`;
  return (
    <div>
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      <input
        id={id}
        name={name}
        type={type}
        defaultValue={value}
        required
        aria-invalid={error !== undefined}
        aria-describedby={error !== undefined ? `${id}_error` : undefined}
        className={INPUT}
      />
      {error !== undefined && (
        <p id={`${id}_error`} className="mt-1 text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

/** Django's `panel/time-slots.html`: the event's days with their availability windows, the
 * windows outside the dates, and the dialog that adds one. */
export default function TimeSlots({
  shell,
  chrome,
  days,
  orphaned,
  pages,
  create,
  date,
}: {
  shell: ShellProps;
  chrome: Chrome;
  days: Day[];
  orphaned: Day[];
  pages: Pages;
  create: boolean;
  date: string;
}) {
  const { t } = translator(shell.locale);
  const errors = (usePage().props.errors ?? {}) as Errors;
  const dialog = useRef<HTMLDialogElement>(null);
  const [pending, setPending] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const base = `/panel/event/${chrome.event.slug}/settings/availability`;
  useEffect(() => {
    if (create && dialog.current?.open === false) dialog.current.showModal();
    if (!create) dialog.current?.close();
  }, [create]);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    router.post(`${base}/create/`, Object.fromEntries(new FormData(event.currentTarget)), {
      preserveState: true,
      onStart: () => setBusy(true),
      onFinish: () => setBusy(false),
      onSuccess: (page) => {
        if (page.props.errors === undefined || Object.keys(page.props.errors).length === 0) {
          dialog.current?.close();
        }
      },
      // NOTE: Django answers a refused window at the address it was posted to; a reload of
      // that address opens the list with an empty form, here as there.
      onError: () =>
        router.replace({ url: `${base}/create/`, preserveState: true, preserveScroll: true }),
    });
  };
  const actions = (entry: Entry) => (
    <div className="flex items-center gap-2">
      <a href={`${base}/${entry.id}/edit/`} className="text-sm text-primary hover:text-primary/80">
        {t("Edit")}
      </a>
      {entry.undeletable !== null ? (
        <span className="text-sm text-foreground-muted">{entry.undeletable}</span>
      ) : (
        <button
          type="button"
          onClick={() => setPending(entry.id)}
          className="text-sm text-danger hover:text-danger/80"
        >
          {t("Delete")}
        </button>
      )}
    </div>
  );
  const header = (
    <a
      href="?create=1"
      className="btn btn-primary"
      aria-controls="time-slot-create-modal"
      aria-haspopup="dialog"
    >
      <Icon icon={plusOutline} className="w-4 h-4" />
      <span className="btn-label">{t("Add availability window")}</span>
    </a>
  );
  const columns =
    days.length === 1 ? "md:grid-cols-1" : days.length === 2 ? "md:grid-cols-2" : "md:grid-cols-3";
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="settings"
      title={t("Event Settings")}
      subtitle={chrome.event.name}
      actions={header}
    >
      <TabShell tabs={settingsTabs(chrome.event.slug, "availability", t)}>
        <div className="mb-6">
          <h2 className="text-sm font-semibold">{t("What are availability windows?")}</h2>
          <p className="text-sm text-foreground-muted mt-1">
            {t(
              "Availability windows are the times proposers pick from when they say when they could host. Without any, they pick parts of a day instead. Windows do not place sessions: you choose each start time when you accept a proposal.",
            )}
          </p>
        </div>
        {pages.total > 1 && (
          <div className="flex items-center justify-between mb-4">
            <div>
              {pages.page > 0 && (
                <a href={`?page=${pages.page - 1}`} className={PAGER}>
                  <Icon icon={chevronLeftMini} className="w-4 h-4 mr-1" />
                  {t("Previous")}
                </a>
              )}
            </div>
            <span className="text-sm text-foreground-muted">
              {t("Page %(current)s of %(total)s")
                .replace("%(current)s", String(pages.page + 1))
                .replace("%(total)s", String(pages.total))}
            </span>
            <div>
              {pages.page < pages.total - 1 && (
                <a href={`?page=${pages.page + 1}`} className={PAGER}>
                  {t("Next")}
                  <Icon icon={chevronRightMini} className="w-4 h-4 ml-1" />
                </a>
              )}
            </div>
          </div>
        )}
        <div className={`grid grid-cols-1 ${columns} gap-4`}>
          {days.map((day) => (
            <div key={day.iso} className="card overflow-hidden flex flex-col">
              <div className="px-4 py-3 bg-bg-tertiary border-b border-border">
                <h3 className="text-sm font-semibold text-foreground-secondary">{day.label}</h3>
              </div>
              <div className="p-4 space-y-2 flex-1">
                {day.startsAt !== null && (
                  <div className={MARKER}>
                    <span className="text-sm text-foreground-muted">
                      {t("Event starts at")} {day.startsAt}
                    </span>
                  </div>
                )}
                {day.slots.map((entry) =>
                  entry.continuesFrom !== null ? (
                    <div
                      key={`${entry.id}-end`}
                      className="flex items-center p-3 rounded-lg border border-dashed border-border bg-bg-tertiary/50"
                    >
                      <span className="text-sm text-foreground-muted">
                        → {entry.end}{" "}
                        <span className="ml-1">
                          ({t("continues from")} {entry.continuesFrom})
                        </span>
                      </span>
                    </div>
                  ) : (
                    <div
                      key={entry.id}
                      className="flex items-center justify-between p-3 rounded-lg border border-border transition"
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-1 h-8 bg-primary rounded-full" />
                        <span className="text-sm font-medium text-foreground">
                          {entry.start} – {entry.end}
                        </span>
                      </div>
                      {actions(entry)}
                    </div>
                  ),
                )}
                {day.slots.length === 0 && (
                  <p className="text-sm text-foreground-muted text-center py-4">
                    {t("No availability windows")}
                  </p>
                )}
                {day.endsAt !== null && (
                  <div className={MARKER}>
                    <span className="text-sm text-foreground-muted">
                      {t("Event ends at")} {day.endsAt}
                    </span>
                  </div>
                )}
              </div>
              <div className="px-4 pb-4">
                <a
                  href={`?create=1&date=${day.iso}`}
                  className="w-full px-3 py-2 text-sm border border-dashed border-border text-foreground-secondary rounded-lg hover:bg-bg-tertiary transition flex items-center justify-center"
                  aria-controls="time-slot-create-modal"
                  aria-haspopup="dialog"
                >
                  <Icon icon={plusOutline} className="w-4 h-4 mr-1" />
                  {t("Add")}
                </a>
              </div>
            </div>
          ))}
        </div>
        {orphaned.length > 0 && (
          <div className="mt-6">
            <h2 className="text-sm font-semibold">{t("Orphaned availability windows")}</h2>
            <p className="text-sm text-foreground-muted mt-1 mb-4">
              {t(
                "These availability windows fall outside the current event dates. Edit them to move within event dates, or delete them.",
              )}
            </p>
            <div className="space-y-2">
              {orphaned.flatMap((day) =>
                day.slots.map((entry) => (
                  <div key={entry.id} className="flex items-center justify-between gap-3 py-3">
                    <span className="text-sm font-medium text-foreground">
                      {day.label} · {entry.start} – {entry.end}
                    </span>
                    {actions(entry)}
                  </div>
                )),
              )}
            </div>
          </div>
        )}
      </TabShell>
      <dialog
        ref={dialog}
        id="time-slot-create-modal"
        className="modal w-[calc(100%-2rem)] max-w-md p-0 m-auto rounded-xl border border-border bg-bg-secondary"
        aria-labelledby="time-slot-create-modal-title"
      >
        <form method="post" onSubmit={submit}>
          <div className="px-6 pt-5 pb-4">
            <h3 id="time-slot-create-modal-title" className="font-semibold text-foreground">
              {t("New availability window")}
            </h3>
            {errors.__all__ !== undefined && (
              <p role="alert" className="mt-3 text-sm text-danger">
                {errors.__all__}
              </p>
            )}
            <div className="mt-4 space-y-4">
              <Input
                name="date"
                label={required(t, t("Date"))}
                type="date"
                value={date}
                error={errors.date}
              />
              <Input
                name="end_date"
                label={required(t, t("End date"))}
                type="date"
                value={date}
                error={errors.end_date}
              />
              <Input
                name="start_time"
                label={required(t, t("Start time"))}
                type="time"
                error={errors.start_time}
              />
              <Input
                name="end_time"
                label={required(t, t("End time"))}
                type="time"
                error={errors.end_time}
              />
            </div>
          </div>
          <div className="modal-footer flex justify-end gap-2 border-t border-border px-6 py-3">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => dialog.current?.close()}
            >
              <span className="btn-label">{t("Cancel")}</span>
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              <span className="btn-label">{t("Add availability window")}</span>
            </button>
          </div>
        </form>
      </dialog>
      <ConfirmDialog
        open={pending !== null}
        message={t("Are you sure you want to delete this availability window?")}
        labels={{ title: t("Please confirm"), cancel: t("Cancel"), confirm: t("Confirm") }}
        onClose={() => setPending(null)}
        onConfirm={() => {
          if (pending !== null) router.post(`${base}/${pending}/do/delete`);
        }}
      />
    </PanelLayout>
  );
}
