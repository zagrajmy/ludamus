import { Link } from "@inertiajs/react";

import type { EventIntegration } from "../../generated/EventIntegration";
import type { ShellProps } from "../../layouts/Shell";

import { Icon } from "../../components/Icon";
import { plusOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout, TabShell, settingsTabs } from "../../layouts/Panel";

const th = "px-6 py-3 text-xs font-medium text-foreground-muted uppercase tracking-wider";

const capfirst = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Django's `panel/integration-settings.html`: every integration of the event, of any kind. */
export default function Integrations({
  shell,
  chrome,
  integrations,
}: {
  shell: ShellProps;
  chrome: Chrome;
  integrations: EventIntegration[];
}) {
  const { t } = translator(shell.locale);
  const slug = chrome.event.slug;
  const base = `/panel/event/${slug}/settings/integrations`;
  const create = (
    <Link href={`${base}/add/`} className="btn btn-primary px-4 py-2 text-sm">
      <Icon icon={plusOutline} className="w-4 h-4" />
      <span className="btn-label">{t("New integration")}</span>
    </Link>
  );
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="settings"
      title={t("Event Settings")}
      subtitle={chrome.event.name}
      actions={create}
    >
      <TabShell tabs={settingsTabs(slug, "integrations", t)}>
        {integrations.length > 0 ? (
          <div className="card overflow-x-auto">
            <table className="min-w-full divide-y divide-border">
              <thead className="bg-bg-tertiary">
                <tr>
                  <th scope="col" className={`${th} text-left`}>
                    {t("Name")}
                  </th>
                  <th scope="col" className={`${th} text-left`}>
                    {t("Kind")}
                  </th>
                  <th scope="col" className={`${th} text-left`}>
                    {t("Implementation")}
                  </th>
                  <th scope="col" className={`${th} text-left`}>
                    {t("Connection")}
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    {t("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="bg-bg-secondary divide-y divide-border">
                {integrations.map((integration) => (
                  <tr key={integration.id} className="hover:bg-bg-tertiary">
                    <td className="px-6 py-4 text-sm font-medium text-foreground">
                      {integration.displayName}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-foreground-secondary">
                      {capfirst(integration.kind)}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-foreground-secondary">
                      <code>{integration.implementation}</code>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-foreground-secondary">
                      {integration.connectionDisplayName}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                      <Link
                        href={`${base}/${integration.id}/edit/`}
                        data-row-action
                        className="text-primary hover:text-primary/80 mr-4"
                      >
                        {t("Edit")}
                      </Link>
                      <Link
                        href={`${base}/${integration.id}/delete/`}
                        className="text-danger hover:text-danger/80"
                      >
                        {t("Delete")}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="card p-8 text-center">
            <p className="text-foreground-muted">
              {t(
                "No integrations yet. Add one to let this event speak through an external system.",
              )}
            </p>
          </div>
        )}
      </TabShell>
    </PanelLayout>
  );
}
