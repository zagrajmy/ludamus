import { Form, Link } from "@inertiajs/react";

import type { GuildMark } from "../../generated/GuildMark";
import type { PersonalField } from "../../generated/PersonalField";
import type { ShellProps } from "../../layouts/Shell";
import type { FacilitatorDetail } from "./FacilitatorDetail";
import type { Choice } from "./Facilitators";

import { GuildAttach, GuildMarkImage } from "../../components/GuildAttach";
import { checkOutline, plusOutline } from "../../components/icons";
import { PersonalFields } from "../../components/PersonalFields";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout } from "../../layouts/Panel";
import { Button } from "../../tessera/Button";
import { CheckboxField } from "../../tessera/Checkbox";
import { Field, FieldError, FieldScope } from "../../tessera/Field";
import { Input } from "../../tessera/Input";
import { Label } from "../../tessera/Label";
import { Select } from "../../tessera/Select";
import { Textarea } from "../../tessera/Textarea";

const FORM_ID = "facilitator-form";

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
      <Button form={FORM_ID} icon={facilitator ? checkOutline : plusOutline}>
        {facilitator ? t("Save") : t("Create Facilitator")}
      </Button>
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
                    <FieldScope name="display_name" error={errors.display_name}>
                      <div>
                        <Label
                          bare
                          className="block text-sm font-medium text-foreground-secondary mb-1"
                        >
                          {t("Display Name")}
                        </Label>
                        <Input
                          bare
                          className={`w-full border ${errors.display_name ? "border-danger" : "border-border"} rounded-lg px-4 py-2 focus:outline-none focus:ring-2 focus:ring-primary`}
                          placeholder={t("e.g., Jan Kowalski")}
                        />
                        <FieldError bare className="mt-1 text-sm text-danger" />
                      </div>
                    </FieldScope>
                  )}
                  <Field
                    name="accreditation_type"
                    label={t("Accreditation type")}
                    error={errors.accreditation_type}
                  >
                    <Select
                      defaultValue={facilitator?.accreditationType ?? "none"}
                      options={accreditationTypes}
                    />
                  </Field>
                  <CheckboxField
                    name="is_collective"
                    label={t("Runs program points in parallel")}
                    help={t(
                      "For a guild or the organizer crew — the timetable stops reporting this facilitator's overlapping program points as a clash.",
                    )}
                    error={errors.is_collective}
                    defaultChecked={facilitator?.isCollective ?? false}
                  />
                  {facilitator ? (
                    <Field
                      name="internal_comment"
                      label={t("Internal comment")}
                      help={t("Visible to organizers only.")}
                      error={errors.internal_comment}
                    >
                      <Textarea rows={3} defaultValue={facilitator.internalComment} />
                    </Field>
                  ) : (
                    <CheckboxField
                      name="assign_me"
                      label={t("Assign me as organizer")}
                      help={t("You handle this facilitator until you step down.")}
                      error={errors.assign_me}
                      defaultChecked
                    />
                  )}
                </div>
              </div>
              {personal.length > 0 && (
                <div className="card-body border-t border-border">
                  <h3 className="text-lg font-semibold text-foreground mb-6">
                    {t("Personal Information")}
                  </h3>
                  <PersonalFields fields={personal} errors={errors} />
                </div>
              )}
            </div>
          )}
        </Form>
      </div>
    </PanelLayout>
  );
}
