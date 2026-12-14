import { router } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { ImportIntegration } from "../../generated/ImportIntegration";
import type { ShellProps } from "../../layouts/Shell";

import { Icon } from "../../components/Icon";
import { checkOutline } from "../../components/icons";
import { ImportShell, formFields } from "../../components/ImportShell";
import { translator } from "../../i18n";
import { type Chrome } from "../../layouts/Panel";

/** Django's `panel/import-json.html`: the raw recipe, editable. */
export default function ImportJson({
  shell,
  chrome,
  integration,
  settingsJson,
}: {
  shell: ShellProps;
  chrome: Chrome;
  integration: ImportIntegration | null;
  settingsJson: string;
}) {
  const { t } = translator(shell.locale);
  const [busy, setBusy] = useState(false);
  const actions = (
    <button type="submit" form="import-json-form" className="btn btn-primary" disabled={busy}>
      <Icon icon={checkOutline} className="w-4 h-4" />
      <span className="btn-label">{t("Save settings")}</span>
    </button>
  );
  return (
    <ImportShell
      shell={shell}
      chrome={chrome}
      integration={integration}
      tab="json"
      actions={actions}
    >
      {(_, base) => {
        const submit = (event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          router.post(`${base}/json/`, formFields(event.currentTarget), {
            preserveScroll: true,
            onStart: () => setBusy(true),
            onFinish: () => setBusy(false),
          });
        };
        return (
          <form id="import-json-form" method="post" onSubmit={submit} className="max-w-3xl">
            <div className="card space-y-3 p-4 sm:p-5">
              <label htmlFor="settings_json" className="block text-sm font-medium text-foreground">
                {t("Import settings (JSON)")}
              </label>
              <textarea
                key={settingsJson}
                id="settings_json"
                name="settings_json"
                rows={24}
                spellCheck={false}
                defaultValue={settingsJson}
                className="w-full rounded-lg border border-border bg-bg-secondary px-3 py-2 font-mono text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
              />
              <p className="text-xs text-foreground-muted">
                {t("Edit the raw mapping the Proposal tab produces. Invalid JSON is rejected.")}
              </p>
            </div>
          </form>
        );
      }}
    </ImportShell>
  );
}
