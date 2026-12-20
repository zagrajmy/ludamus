import { Form, Link } from "@inertiajs/react";

import type { GuildMark } from "../../generated/GuildMark";
import type { PersonalField } from "../../generated/PersonalField";
import type { ShellProps } from "../../layouts/Shell";
import type { FacilitatorDetail } from "./FacilitatorDetail";
import type { Choice } from "./Facilitators";

import { GuildAttach, GuildMarkImage } from "../../components/GuildAttach";
import { Icon } from "../../components/Icon";
import { checkOutline, plusOutline } from "../../components/icons";
import { PersonalFields } from "../../components/PersonalFields";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout } from "../../layouts/Panel";

const FORM_ID = "facilitator-form";

const input =
  "w-full border rounded-lg px-4 py-2 bg-bg-secondary focus:outline-none focus:ring-2 focus:ring-primary";

function FieldError({ message }: { message: string | undefined }) {
  return message ? <p className="mt-1 text-sm text-danger">{message}</p> : null;
}

function Checkbox({
  name,
  label,
  help,
  checked,
}: {
  name: string;
  label: string;
  help: string;
  checked: boolean;
}) {
  return (
    <div className="flex items-start gap-3">
      <input
        id={`id_${name}`}
        name={name}
        type="checkbox"
        defaultChecked={checked}
        aria-describedby={`id_${name}_help`}
        className="mt-1 size-4"
      />
      <div>
        <label htmlFor={`id_${name}`} className="text-sm font-medium text-foreground-secondary">
          {label}
        </label>
        <p id={`id_${name}_help`} className="text-xs text-foreground-muted">
          {help}
        </p>
      </div>
    </div>
  );
}

/** Django's `facilitator-create.html` and `facilitator-edit.html`: one form, two pages. */
export default function FacilitatorForm({
  shell,
  chrome,
  facilitator,
  accreditationTypes,
  personal,
  guildOptions = [],
}: {
  shell: ShellProps;
  chrome: Chrome;
  facilitator: FacilitatorDetail | null;
  accreditationTypes: Choice[];
  personal: PersonalField[];
  guildOptions?: GuildMark[];
}) {
  const { t } = translator(shell.locale);
  const base = `/panel/event/${chrome.event.slug}/facilitators`;
  const action = facilitator ? `${base}/${facilitator.slug}/edit/` : `${base}/create/`;
  const cancel = facilitator ? `${base}/${facilitator.slug}/` : `${base}/`;
  const actions = (
    <div className="flex items-center space-x-3">
      <Link href={cancel} className="btn btn-secondary px-4 py-2 text-sm">
        {t("Cancel")}
      </Link>
      <button type="submit" form={FORM_ID} className="btn btn-primary px-4 py-2 text-sm">
        <Icon icon={facilitator ? checkOutline : plusOutline} className="w-4 h-4" />
        <span className="btn-label">{facilitator ? t("Save") : t("Create Facilitator")}</span>
      </button>
    </div>
  );
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="facilitators"
      title={facilitator ? facilitator.displayName : t("New Facilitator")}
      subtitle={`${chrome.event.name} · ${t("Facilitators")}`}
      actions={actions}
    >
      <div className="panel-bleed p-3 sm:p-4 lg:p-6">
        <Form id={FORM_ID} action={action} method="post" className="max-w-2xl">
          {({ errors }) => (
            <div className="card">
              <div className="card-body">
                <h3 className="text-lg font-semibold text-foreground mb-6">
                  {t("Facilitator Details")}
                </h3>
                <div className="space-y-6">
                  {facilitator ? (
                    <dl className="space-y-6">
                      <div>
                        <dt className="text-xs text-foreground-muted">{t("Display Name")}</dt>
                        <dd className="text-foreground">{facilitator.displayName}</dd>
                        <p className="mt-1 text-xs text-foreground-muted">
                          {t(
                            "Cached name from the submission wizard — edit the proposal's presenter name to change the byline.",
                          )}
                        </p>
                      </div>
                      <div>
                        <dt className="text-xs text-foreground-muted">{t("Guild")}</dt>
                        <dd className="text-foreground">
                          {facilitator.guild ? (
                            <a
                              href={`/multiverse/panel/guilds/${facilitator.guild.id}/edit/`}
                              className="inline-flex items-center gap-1.5 text-primary hover:text-primary/80"
                            >
                              <GuildMarkImage guild={facilitator.guild} size="size-5" t={t} />
                              {facilitator.guild.name}
                            </a>
                          ) : (
                            <span className="inline-flex items-center gap-1.5">
                              <span className="text-foreground-muted">—</span>
                              <GuildAttach
                                action={`${base}/${facilitator.slug}/do/assign-guild`}
                                name={facilitator.displayName}
                                options={guildOptions}
                                t={t}
                              />
                            </span>
                          )}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-foreground-muted">{t("Organizer")}</dt>
                        <dd className="text-foreground">
                          {facilitator.organizer ?? (
                            <span className="text-foreground-muted">—</span>
                          )}
                        </dd>
                        <p className="mt-1 text-xs text-foreground-muted">
                          {t(
                            "The organizer handling this facilitator. Take them on from the facilitator list.",
                          )}
                        </p>
                      </div>
                    </dl>
                  ) : (
                    <div>
                      <label
                        className="block text-sm font-medium text-foreground-secondary mb-1"
                        htmlFor="id_display_name"
                      >
                        {t("Display Name")}
                      </label>
                      <input
                        type="text"
                        name="display_name"
                        id="id_display_name"
                        aria-invalid={errors.display_name ? true : undefined}
                        className={`${input} ${errors.display_name ? "border-danger" : "border-border"}`}
                        placeholder={t("e.g., Jan Kowalski")}
                      />
                      <FieldError message={errors.display_name} />
                    </div>
                  )}
                  <div>
                    <label
                      className="block text-sm font-medium text-foreground-secondary mb-1"
                      htmlFor="id_accreditation_type"
                    >
                      {t("Accreditation type")}
                    </label>
                    <select
                      id="id_accreditation_type"
                      name="accreditation_type"
                      defaultValue={facilitator?.accreditationType ?? "none"}
                      className={`${input} border-border`}
                    >
                      {accreditationTypes.map((choice) => (
                        <option key={choice.value} value={choice.value}>
                          {choice.label}
                        </option>
                      ))}
                    </select>
                    <FieldError message={errors.accreditation_type} />
                  </div>
                  <Checkbox
                    name="is_collective"
                    label={t("Runs program points in parallel")}
                    help={t(
                      "For a guild or the organizer crew — the timetable stops reporting this facilitator's overlapping program points as a clash.",
                    )}
                    checked={facilitator?.isCollective ?? false}
                  />
                  {facilitator ? (
                    <div>
                      <label
                        className="block text-sm font-medium text-foreground-secondary mb-1"
                        htmlFor="id_internal_comment"
                      >
                        {t("Internal comment")}
                      </label>
                      <textarea
                        id="id_internal_comment"
                        name="internal_comment"
                        rows={3}
                        defaultValue={facilitator.internalComment}
                        aria-describedby="id_internal_comment_help"
                        className={`${input} border-border`}
                      />
                      <p id="id_internal_comment_help" className="text-xs text-foreground-muted">
                        {t("Visible to organizers only.")}
                      </p>
                    </div>
                  ) : (
                    <Checkbox
                      name="assign_me"
                      label={t("Assign me as organizer")}
                      help={t("You handle this facilitator until you step down.")}
                      checked
                    />
                  )}
                </div>
              </div>
              {personal.length > 0 && (
                <div className="card-body border-t border-border">
                  <h3 className="text-lg font-semibold text-foreground mb-6">
                    {t("Personal Information")}
                  </h3>
                  <PersonalFields
                    fields={personal}
                    errors={errors}
                    customLabel={(question) => t("Custom value for: %(question)s", { question })}
                  />
                </div>
              )}
            </div>
          )}
        </Form>
      </div>
    </PanelLayout>
  );
}
