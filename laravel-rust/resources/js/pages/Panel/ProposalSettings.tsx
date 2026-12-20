import { router } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { ProposalSettings as Settings } from "../../generated/ProposalSettings";
import type { ShellProps } from "../../layouts/Shell";

import { checkOutline } from "../../components/icons";
import { MarkdownTextarea } from "../../components/MarkdownTextarea";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout, TabShell, settingsTabs } from "../../layouts/Panel";
import { Button } from "../../tessera/Button";
import { Checkbox } from "../../tessera/Checkbox";
import { Field } from "../../tessera/Field";
import { Input } from "../../tessera/Input";
import { Label } from "../../tessera/Label";

const LABEL = "block text-sm font-medium text-foreground-secondary mb-1";
const INPUT =
  "w-full border border-border rounded-lg px-4 py-2 focus:outline-none focus:ring-2 focus:ring-primary";

/** Django's `panel/proposal-settings.html`: the Call for proposals tab. */
export default function ProposalSettings({
  shell,
  chrome,
  settings,
}: {
  shell: ShellProps;
  chrome: Chrome;
  settings: Settings;
}) {
  const { t } = translator(shell.locale);
  const [busy, setBusy] = useState(false);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    router.post(
      `/panel/event/${chrome.event.slug}/settings/proposals/`,
      Object.fromEntries(new FormData(event.currentTarget)),
      {
        preserveState: true,
        preserveScroll: true,
        onStart: () => setBusy(true),
        onFinish: () => setBusy(false),
      },
    );
  };
  const save = (
    <Button form="proposal-settings-form" icon={checkOutline} disabled={busy}>
      {t("Save Settings")}
    </Button>
  );
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="settings"
      title={t("Event Settings")}
      subtitle={chrome.event.name}
      actions={save}
    >
      <TabShell tabs={settingsTabs(chrome.event.slug, "proposals", t)}>
        <form id="proposal-settings-form" onSubmit={submit} className="max-w-2xl">
          <div className="space-y-6">
            <div className="card">
              <div className="card-body">
                <Field
                  name="proposal_description"
                  label={t("Proposal Description")}
                  help={t("Shown above every step of the proposal form.")}
                >
                  <MarkdownTextarea
                    id="id_proposal_description"
                    name="proposal_description"
                    defaultValue={settings.description}
                    describedBy="id_proposal_description_help"
                    published
                  />
                </Field>
              </div>
            </div>
            <div className="card">
              <div className="card-body">
                <h3 className="text-lg font-semibold text-foreground mb-6">
                  {t("Proposal Period")}
                </h3>
                <div className="space-y-6">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                    <div>
                      <Label bare className={LABEL} htmlFor="id_proposal_start_time">
                        {t("Proposals Open")}
                      </Label>
                      <Input
                        bare
                        id="id_proposal_start_time"
                        name="proposal_start_time"
                        type="datetime-local"
                        defaultValue={settings.startTime}
                        className={INPUT}
                      />
                    </div>
                    <div>
                      <Label bare className={LABEL} htmlFor="id_proposal_end_time">
                        {t("Proposals Close")}
                      </Label>
                      <Input
                        bare
                        id="id_proposal_end_time"
                        name="proposal_end_time"
                        type="datetime-local"
                        defaultValue={settings.endTime}
                        className={INPUT}
                      />
                    </div>
                  </div>
                  <p className="text-sm text-foreground-muted">
                    {t("Leave both empty to disable proposals.")}
                  </p>
                  <Checkbox
                    id="id_apply_dates_to_categories"
                    name="apply_dates_to_categories"
                    label={t("Apply these dates to all proposal categories")}
                  />
                </div>
              </div>
            </div>
            <div className="card">
              <div className="card-body">
                <h3 className="text-lg font-semibold text-foreground mb-2">
                  {t("Anonymous proposals")}
                </h3>
                <p className="text-sm text-foreground-muted mb-6">
                  {t(
                    "Let people submit proposals without logging in. They provide a contact email instead of an account.",
                  )}
                </p>
                <Checkbox
                  id="id_allow_anonymous_proposals"
                  name="allow_anonymous_proposals"
                  label={t("Allow anonymous proposal submissions")}
                  defaultChecked={settings.allowAnonymousProposals}
                />
              </div>
            </div>
          </div>
        </form>
      </TabShell>
    </PanelLayout>
  );
}
