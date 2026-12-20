import { router, usePage } from "@inertiajs/react";
import { type FormEvent, type ReactNode, useState } from "react";

import type { CategoryConfig } from "../../generated/CategoryConfig";
import type { CfpCategorySettings as Category } from "../../generated/CfpCategorySettings";
import type { ShellProps } from "../../layouts/Shell";

import { Durations, SessionFieldPicker, WaitingList } from "../../components/CategoryConfig";
import { CsrfField } from "../../components/CsrfField";
import { Icon } from "../../components/Icon";
import { checkOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout } from "../../layouts/Panel";

const INPUT =
  "w-full border border-border aria-invalid:border-danger rounded-lg px-4 py-2 focus:outline-none focus:ring-2 focus:ring-primary";
const LABEL = "block text-sm font-medium text-foreground-secondary mb-1";

function Labelled({
  id,
  label,
  error,
  note,
  children,
}: {
  id: string;
  label: string;
  error: string | undefined;
  note?: string;
  children: ReactNode;
}) {
  return (
    <div>
      <label className={LABEL} htmlFor={id}>
        {label}
      </label>
      {children}
      {note !== undefined && <p className="mt-1 text-sm text-foreground-muted">{note}</p>}
      {error !== undefined && (
        <p id={`${id}_error`} className="mt-1 text-sm text-danger">
          {error}
        </p>
      )}
    </div>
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
  const invalid = (field: string) =>
    errors[field] !== undefined
      ? { "aria-invalid": true, "aria-describedby": `id_${field}_error` }
      : {};
  const actions = (
    <div className="flex items-center space-x-3">
      <a href={`${base}/`} className="btn btn-secondary px-4 py-2 text-sm">
        <span className="btn-label">{t("Cancel")}</span>
      </a>
      <button
        type="submit"
        form="cfp-edit-form"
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
                <Labelled id="id_name" label={tc("place", "Name")} error={errors.name}>
                  <input
                    type="text"
                    name="name"
                    id="id_name"
                    defaultValue={category.name}
                    className={INPUT}
                    placeholder={t("e.g., RPG Sessions, Workshops, Lectures")}
                    {...invalid("name")}
                  />
                </Labelled>
                <Labelled id="id_description" label={t("Description")} error={errors.description}>
                  <textarea
                    name="description"
                    id="id_description"
                    rows={3}
                    defaultValue={category.description}
                    className={INPUT}
                    placeholder={t("Describe this category for proposers.")}
                  />
                </Labelled>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                  <Labelled
                    id="id_start_time"
                    label={t("Submissions open")}
                    error={errors.start_time}
                  >
                    <input
                      type="datetime-local"
                      name="start_time"
                      id="id_start_time"
                      defaultValue={category.startTime}
                      className={INPUT}
                      {...invalid("start_time")}
                    />
                  </Labelled>
                  <Labelled id="id_end_time" label={t("Submissions close")} error={errors.end_time}>
                    <input
                      type="datetime-local"
                      name="end_time"
                      id="id_end_time"
                      defaultValue={category.endTime}
                      className={INPUT}
                      {...invalid("end_time")}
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
                  id="id_min_participants_limit"
                  label={t("Minimum participants")}
                  error={errors.min_participants_limit}
                  note={t("0 = no minimum")}
                >
                  <input
                    type="number"
                    min={0}
                    name="min_participants_limit"
                    id="id_min_participants_limit"
                    defaultValue={category.minParticipantsLimit}
                    className={INPUT}
                    {...invalid("min_participants_limit")}
                  />
                </Labelled>
                <Labelled
                  id="id_max_participants_limit"
                  label={t("Maximum participants")}
                  error={errors.max_participants_limit}
                  note={t("0 = no limit")}
                >
                  <input
                    type="number"
                    min={0}
                    name="max_participants_limit"
                    id="id_max_participants_limit"
                    defaultValue={category.maxParticipantsLimit}
                    className={INPUT}
                    {...invalid("max_participants_limit")}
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
              <div className="flex items-center gap-3">
                <input
                  id="asks-availability"
                  name="asks_availability"
                  type="checkbox"
                  defaultChecked={category.asksAvailability}
                  className="size-4 rounded border-border"
                />
                <label htmlFor="asks-availability" className="text-sm text-foreground-secondary">
                  {t("Ask when they could host")}
                </label>
              </div>
            </div>
          </div>
        </form>
      </div>
    </PanelLayout>
  );
}
