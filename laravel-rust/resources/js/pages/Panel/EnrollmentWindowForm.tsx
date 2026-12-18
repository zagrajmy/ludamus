import { router, usePage } from "@inertiajs/react";
import { type FormEvent, type ReactNode, useState } from "react";

import type { EnrollmentWindowForm as Form } from "../../generated/EnrollmentWindowForm";
import type { ShellProps } from "../../layouts/Shell";

import { CsrfField } from "../../components/CsrfField";
import { Icon } from "../../components/Icon";
import { checkOutline } from "../../components/icons";
import { required } from "../../components/RequiredMark";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout, TabShell, settingsTabs } from "../../layouts/Panel";

const control =
  "w-full border rounded-lg px-4 py-2 bg-bg-primary focus:outline-none focus:ring-2 focus:ring-primary";
const box = "w-4 h-4 rounded border-border text-primary focus:ring-primary";

type Errors = Record<string, string | undefined>;
type FieldProps = {
  id: string;
  name: string;
  className: string;
  "aria-invalid": boolean;
  "aria-describedby"?: string;
};

function Field({
  name,
  label,
  help,
  errors,
  children,
}: {
  name: string;
  label: ReactNode;
  help?: string;
  errors: Errors;
  children: (props: FieldProps) => ReactNode;
}) {
  const id = `id_${name}`;
  const error = errors[name];
  const described = [
    error === undefined ? "" : `${id}_error`,
    help === undefined ? "" : `${id}_help`,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-foreground-secondary mb-1">
        {label}
      </label>
      {children({
        id,
        name,
        className: `${control} ${error === undefined ? "border-border" : "border-danger"}`,
        "aria-invalid": error !== undefined,
        "aria-describedby": described === "" ? undefined : described,
      })}
      {error !== undefined && (
        <p id={`${id}_error`} className="mt-1 text-sm text-danger">
          {error}
        </p>
      )}
      {help !== undefined && (
        <p id={`${id}_help`} className="mt-1 text-xs text-foreground-muted">
          {help}
        </p>
      )}
    </div>
  );
}

function Check({
  name,
  label,
  help,
  checked,
}: {
  name: string;
  label: string;
  help?: string;
  checked: boolean;
}) {
  return (
    <div>
      <label className="flex items-center gap-2 cursor-pointer">
        <input
          type="checkbox"
          name={name}
          id={`id_${name}`}
          defaultChecked={checked}
          className={box}
        />
        <span className="text-sm font-medium text-foreground">{label}</span>
      </label>
      {help !== undefined && <p className="mt-1 text-xs text-foreground-muted">{help}</p>}
    </div>
  );
}

function Card({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  return (
    <div className="card">
      <div className="card-body">
        <h2 className="text-lg font-semibold text-foreground mb-2">{title}</h2>
        <p className="text-sm text-foreground-muted mb-6">{intro}</p>
        {children}
      </div>
    </div>
  );
}

/** Django's `panel/enrollment-window-form.html`: one enrollment window's period, seats,
 * access and notice. */
export default function EnrollmentWindowForm({
  shell,
  chrome,
  form,
}: {
  shell: ShellProps;
  chrome: Chrome;
  form: Form;
}) {
  const { t } = translator(shell.locale);
  const errors = (usePage().props.errors ?? {}) as Errors;
  const [busy, setBusy] = useState(false);
  const base = `/panel/event/${chrome.event.slug}/settings/enrollment`;
  const action = form.id === null ? `${base}/create/` : `${base}/${form.id}/edit/`;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const flag = (name: string) => (data.get(name) === null ? "" : "on");
    router.post(
      action,
      {
        start_time: String(data.get("start_time") ?? ""),
        end_time: String(data.get("end_time") ?? ""),
        percentage_slots: String(data.get("percentage_slots") ?? ""),
        max_waitlist_sessions: String(data.get("max_waitlist_sessions") ?? ""),
        banner_text: String(data.get("banner_text") ?? ""),
        limit_to_end_time: flag("limit_to_end_time"),
        restrict_to_configured_users: flag("restrict_to_configured_users"),
        allow_anonymous_enrollment: flag("allow_anonymous_enrollment"),
      },
      { preserveState: true, onStart: () => setBusy(true), onFinish: () => setBusy(false) },
    );
  };
  const actions = (
    <div className="flex items-center gap-3">
      <a href={`${base}/`} className="btn btn-secondary px-4 py-2 text-sm">
        <span className="btn-label">{t("Cancel")}</span>
      </a>
      <button
        type="submit"
        form="enrollment-window-form"
        className="btn btn-primary px-4 py-2 text-sm"
        disabled={busy}
      >
        <Icon icon={checkOutline} className="w-4 h-4" />
        <span className="btn-label">{t("Save window")}</span>
      </button>
    </div>
  );
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="settings"
      title={form.id === null ? t("Add Enrollment Window") : t("Edit Enrollment Window")}
      subtitle={`${chrome.event.name} · ${t("Enrollment")}`}
      actions={actions}
    >
      <TabShell tabs={settingsTabs(chrome.event.slug, "enrollment", t)}>
        <form
          id="enrollment-window-form"
          method="post"
          action={action}
          onSubmit={submit}
          className="max-w-2xl space-y-6"
        >
          <CsrfField />
          {errors.__all__ !== undefined && (
            <div role="alert" className="rounded-lg bg-danger-bg p-3 text-sm text-danger-text">
              {errors.__all__}
            </div>
          )}
          <Card
            title={t("Enrollment period")}
            intro={t("Participants can enroll while this window is active.")}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              <Field name="start_time" label={required(t, t("Enrollment opens"))} errors={errors}>
                {(props) => (
                  <input type="datetime-local" required defaultValue={form.startTime} {...props} />
                )}
              </Field>
              <Field name="end_time" label={required(t, t("Enrollment closes"))} errors={errors}>
                {(props) => (
                  <input type="datetime-local" required defaultValue={form.endTime} {...props} />
                )}
              </Field>
            </div>
            <div className="mt-6">
              <Check
                name="limit_to_end_time"
                label={t("Apply only to sessions starting before enrollment closes")}
                checked={form.limitToEndTime}
              />
            </div>
          </Card>
          <Card
            title={t("Capacity and waiting list")}
            intro={t("Control how many seats open and how many waiting lists one person may join.")}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              <Field
                name="percentage_slots"
                label={required(t, t("Seats available during this window"))}
                help={t("Percentage of each session's capacity available for enrollment.")}
                errors={errors}
              >
                {(props) => (
                  <input
                    type="number"
                    min="1"
                    max="100"
                    required
                    defaultValue={form.percentageSlots}
                    {...props}
                  />
                )}
              </Field>
              <Field
                name="max_waitlist_sessions"
                label={required(t, t("Waiting-list limit per person"))}
                help={t("Use 0 to disable waiting lists during this window.")}
                errors={errors}
              >
                {(props) => (
                  <input
                    type="number"
                    min="0"
                    required
                    defaultValue={form.maxWaitlistSessions}
                    {...props}
                  />
                )}
              </Field>
            </div>
          </Card>
          <Card title={t("Access")} intro={t("Choose who may enroll while this window is active.")}>
            <div className="space-y-6">
              <Check
                name="restrict_to_configured_users"
                label={t("Require explicit enrollment access")}
                help={t("Only people allowed by user, domain, or membership settings can enroll.")}
                checked={form.restrictToConfiguredUsers}
              />
              <Check
                name="allow_anonymous_enrollment"
                label={t("Allow enrollment without an account")}
                checked={form.allowAnonymousEnrollment}
              />
            </div>
          </Card>
          <Card
            title={t("Participant notice")}
            intro={t(
              "Add a short message when participants need context about this enrollment stage.",
            )}
          >
            <Field
              name="banner_text"
              label={t("Enrollment notice")}
              help={t("Shown to participants while this enrollment window is active.")}
              errors={errors}
            >
              {(props) => <textarea rows={3} defaultValue={form.bannerText} {...props} />}
            </Field>
          </Card>
        </form>
      </TabShell>
    </PanelLayout>
  );
}
