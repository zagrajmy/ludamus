import { router, usePage } from "@inertiajs/react";
import { type FormEvent, type ReactNode, useState } from "react";

import type { CategoryConfig } from "../../generated/CategoryConfig";
import type { CfpCategorySettings as Category } from "../../generated/CfpCategorySettings";
import type { ShellProps } from "../../layouts/Shell";

import { Durations, SessionFieldPicker, WaitingList } from "../../components/CategoryConfig";
import { CsrfField } from "../../components/CsrfField";
import { checkOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout } from "../../layouts/Panel";
import { Button } from "../../tessera/Button";
import { CheckboxToggle } from "../../tessera/Checkbox";
import { FieldError, FieldScope } from "../../tessera/Field";
import { Input } from "../../tessera/Input";
import { Label } from "../../tessera/Label";
import { Textarea } from "../../tessera/Textarea";

const INPUT =
  "w-full border border-border aria-invalid:border-danger rounded-lg px-4 py-2 focus:outline-none focus:ring-2 focus:ring-primary";
const LABEL = "block text-sm font-medium text-foreground-secondary mb-1";

function Labelled({
  name,
  label,
  error,
  note,
  children,
}: {
  name: string;
  label: string;
  error: string | undefined;
  note?: string;
  children: ReactNode;
}) {
  return (
    <FieldScope name={name} error={error}>
      <div>
        <Label bare className={LABEL}>
          {label}
        </Label>
        {children}
        {note !== undefined && <p className="mt-1 text-sm text-foreground-muted">{note}</p>}
        <FieldError bare className="mt-1 text-sm text-danger" />
      </div>
    </FieldScope>
  );
}

/** Django's `panel/cfp-edit.html`: the category's details, window, limits, waiting-list
 * mode, durations, session fields and availability. */
export default function CfpEdit({
  shell,
  chrome,
  category,
  config,
}: {
  shell: ShellProps;
  chrome: Chrome;
  category: Category;
  config: CategoryConfig;
}) {
  const { t, tc, n } = translator(shell.locale);
  const errors = (usePage().props.errors ?? {}) as Record<string, string | undefined>;
  const [busy, setBusy] = useState(false);
  const base = `/panel/event/${chrome.event.slug}/cfp`;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    // NOTE: each allowed duration posts under the same name; they travel as one list.
    const payload = { ...Object.fromEntries(form), durations: form.getAll("durations").join(",") };
    router.post(`${base}/${category.slug}/`, payload, {
      preserveState: true,
      onStart: () => setBusy(true),
      onFinish: () => setBusy(false),
    });
  };
  const actions = (
    <div className="flex items-center space-x-3">
      <Button href={`${base}/`} variant="secondary">
        {t("Cancel")}
      </Button>
      <Button form="cfp-edit-form" icon={checkOutline} disabled={busy}>
        {t("Save")}
      </Button>
    </div>
  );
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="session-config"
      title={t("Configure Category")}
      subtitle={`${chrome.event.name} · ${t("Session configuration")}`}
      actions={actions}
    >
      <div className="panel-bleed">
        <form id="cfp-edit-form" method="post" onSubmit={submit} className="max-w-2xl space-y-6">
          <CsrfField />
          <div className="card">
            <div className="card-body">
              <h3 className="text-lg font-semibold text-foreground mb-6">
                {t("Category Details")}
              </h3>
              <div className="space-y-6">
                <Labelled name="name" label={tc("place", "Name")} error={errors.name}>
                  <Input
                    bare
                    type="text"
                    defaultValue={category.name}
                    className={INPUT}
                    placeholder={t("e.g., RPG Sessions, Workshops, Lectures")}
                  />
                </Labelled>
                <Labelled name="description" label={t("Description")} error={errors.description}>
                  <Textarea
                    bare
                    rows={3}
                    defaultValue={category.description}
                    className={INPUT}
                    placeholder={t("Describe this category for proposers.")}
                  />
                </Labelled>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                  <Labelled
                    name="start_time"
                    label={t("Submissions open")}
                    error={errors.start_time}
                  >
                    <Input
                      bare
                      type="datetime-local"
                      defaultValue={category.startTime}
                      className={INPUT}
                    />
                  </Labelled>
                  <Labelled name="end_time" label={t("Submissions close")} error={errors.end_time}>
                    <Input
                      bare
                      type="datetime-local"
                      defaultValue={category.endTime}
                      className={INPUT}
                    />
                  </Labelled>
                </div>
              </div>
            </div>
          </div>
          <div className="card">
            <div className="card-body">
              <h3 className="text-lg font-semibold text-foreground mb-2">
                {t("Participant Limits")}
              </h3>
              <p className="text-sm text-foreground-muted mb-6">
                {t(
                  "Bounds on what a proposal submitted through the call for proposals may ask for. Your own forms in this panel are not limited by them.",
                )}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                <Labelled
                  name="min_participants_limit"
                  label={t("Minimum participants")}
                  error={errors.min_participants_limit}
                  note={t("0 = no minimum")}
                >
                  <Input
                    bare
                    type="number"
                    min={0}
                    defaultValue={String(category.minParticipantsLimit)}
                    className={INPUT}
                  />
                </Labelled>
                <Labelled
                  name="max_participants_limit"
                  label={t("Maximum participants")}
                  error={errors.max_participants_limit}
                  note={t("0 = no limit")}
                >
                  <Input
                    bare
                    type="number"
                    min={0}
                    defaultValue={String(category.maxParticipantsLimit)}
                    className={INPUT}
                  />
                </Labelled>
              </div>
              {errors.participants_limits !== undefined && (
                <p className="mt-2 text-sm text-danger">{errors.participants_limits}</p>
              )}
            </div>
          </div>
          <WaitingList
            t={t}
            mode={config.promotionMode}
            minutes={config.offerClaimWindowMinutes}
            error={errors.offer_claim_window_minutes}
          />
          <Durations t={t} initial={config.durations} />
          <SessionFieldPicker
            t={t}
            fields={config.sessionFields}
            proposalCount={config.proposalCount}
            proposalNote={n(
              "There is %(count)s existing proposal for this category.",
              "There are %(count)s existing proposals for this category.",
              config.proposalCount,
              { count: config.proposalCount },
            )}
            fieldsUrl={`${base}/session-fields/`}
          />
          <div className="card">
            <div className="card-body">
              <h3 className="text-lg font-semibold text-foreground mb-2">{t("Availability")}</h3>
              <p className="text-sm text-foreground-muted mb-6">
                {t(
                  "Ask proposers when they could run this. Where the event has availability windows, they pick from those; otherwise they pick parts of a day (a morning, an evening, and so on) taken from the event's own dates, so there is nothing else to set up.",
                )}
              </p>
              <CheckboxToggle
                id="asks-availability"
                name="asks_availability"
                defaultChecked={category.asksAvailability}
                label={t("Ask when they could host")}
              />
            </div>
          </div>
        </form>
      </div>
    </PanelLayout>
  );
}
