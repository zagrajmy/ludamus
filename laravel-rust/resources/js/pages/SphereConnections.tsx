import { Link } from "@inertiajs/react";

import type { PanelConnection as Connection } from "../generated/PanelConnection";

import { Icon } from "../components/Icon";
import { pencilSquareOutline, plusOutline, trashOutline } from "../components/icons";
import { translator } from "../i18n";
import { PanelLayout, type SphereChrome, TabShell, sphereTabs } from "../layouts/Panel";
import { type ShellProps } from "../layouts/Shell";

const BASE = "/multiverse/panel/connections";
const th = "px-6 py-3 text-xs font-semibold text-foreground uppercase tracking-wider";

/** Django's `sphere/panel/connections/list.html`. */
export default function SphereConnections({
  shell,
  chrome,
  connections,
}: {
  shell: ShellProps;
  chrome: SphereChrome;
  connections: Connection[];
}) {
  const { t } = translator(shell.locale);
  const create = (
    <Link href={`${BASE}/create/`} className="btn btn-primary inline-flex items-center">
      <Icon icon={plusOutline} className="w-4 h-4 mr-2" />
      {t("New connection")}
    </Link>
  );
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="sphere-settings"
      title={t("Import connections")}
      subtitle={shell.sphereName}
      actions={
        <a href={`${BASE}/create/`} className="btn btn-primary px-4 py-2 text-sm">
          <Icon icon={plusOutline} className="w-4 h-4" />
          <span className="btn-label">{t("New connection")}</span>
        </a>
      }
    >
      <TabShell tabs={sphereTabs("connections", t)} label={t("Sphere settings sections")}>
        {connections.length > 0 ? (
          <div className="card overflow-hidden">
            <table className="min-w-full divide-y divide-border">
              <caption className="sr-only">{t("Import connections for this sphere")}</caption>
              <thead className="bg-bg-tertiary rounded-t-lg">
                <tr>
                  <th scope="col" className={`${th} text-left`}>
                    {t("Display name")}
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    {t("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {connections.map((connection) => (
                  <tr key={connection.id} className="hover:bg-bg-tertiary">
                    <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-foreground">
                      {connection.displayName}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                      <div role="group" aria-label={t("Row actions")}>
                        <Link
                          href={`${BASE}/${connection.id}/edit/`}
                          data-row-action
                          className="text-primary hover:text-primary/80 mr-4 inline-flex items-center"
                        >
                          <Icon icon={pencilSquareOutline} className="w-4 h-4 mr-1" />
                          {t("Edit")}
                        </Link>
                        <Link
                          href={`${BASE}/${connection.id}/do/delete/`}
                          className="text-danger hover:text-danger/80 inline-flex items-center"
                        >
                          <Icon icon={trashOutline} className="w-4 h-4 mr-1" />
                          {t("Delete")}
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="card p-8 text-center">
            <p className="text-foreground-muted mb-3">{t("No connections yet.")}</p>
            {create}
          </div>
        )}
      </TabShell>
    </PanelLayout>
  );
}
