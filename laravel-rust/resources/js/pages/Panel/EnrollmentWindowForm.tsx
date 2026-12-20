import { router, usePage } from "@inertiajs/react";
import { type FormEvent, type ReactNode, useState } from "react";

import type { EnrollmentWindowForm as Form } from "../../generated/EnrollmentWindowForm";
import type { ShellProps } from "../../layouts/Shell";

import { CsrfField } from "../../components/CsrfField";
import { checkOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout, TabShell, settingsTabs } from "../../layouts/Panel";
import { Button } from "../../tessera/Button";
import { Checkbox } from "../../tessera/Checkbox";
import { Field, FormErrors, HelpText } from "../../tessera/Field";
import { Input } from "../../tessera/Input";
import { Textarea } from "../../tessera/Textarea";

type Errors = Record<string, string | undefined>;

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
    <div className="flex flex-col gap-y-0.5 not-last:mb-4">
      <Checkbox id={`id_${name}`} name={name} label={label} defaultChecked={checked} />
      {help !== undefined && <HelpText>{help}</HelpText>}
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
      <Button href={`${base}/`} variant="secondary">
        {t("Cancel")}
      </Button>
      <Button form="enrollment-window-form" icon={checkOutline} disabled={busy}>
        {t("Save window")}
      </Button>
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
          <FormErrors errors={[errors.__all__]} />
          <Card
            title={t("Enrollment period")}
            intro={t("Participants can enroll while this window is active.")}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              <Field
                name="start_time"
                label={t("Enrollment opens")}
                error={errors.start_time}
                required
              >
                <Input type="datetime-local" defaultValue={form.startTime} />
              </Field>
              <Field
                name="end_time"
                label={t("Enrollment closes")}
                error={errors.end_time}
                required
              >
                <Input type="datetime-local" defaultValue={form.endTime} />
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
                label={t("Seats available during this window")}
                help={t("Percentage of each session's capacity available for enrollment.")}
                error={errors.percentage_slots}
                required
              >
                <Input type="number" min="1" max="100" defaultValue={form.percentageSlots} />
              </Field>
              <Field
                name="max_waitlist_sessions"
                label={t("Waiting-list limit per person")}
                help={t("Use 0 to disable waiting lists during this window.")}
                error={errors.max_waitlist_sessions}
                required
              >
                <Input type="number" min="0" defaultValue={form.maxWaitlistSessions} />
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
              error={errors.banner_text}
            >
              <Textarea rows={3} defaultValue={form.bannerText} />
            </Field>
          </Card>
        </form>
      </TabShell>
    </PanelLayout>
  );
}
