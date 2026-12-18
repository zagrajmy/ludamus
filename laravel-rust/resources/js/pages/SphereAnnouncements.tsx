import { Link } from "@inertiajs/react";

import type { PanelAnnouncement as Announcement } from "../generated/PanelAnnouncement";

import { Icon } from "../components/Icon";
import { pencilSquareOutline, plusOutline, trashOutline } from "../components/icons";
import { translator } from "../i18n";
import { PanelLayout, type SphereChrome, TabShell, sphereTabs } from "../layouts/Panel";
import { type ShellProps } from "../layouts/Shell";

const BASE = "/multiverse/panel/announcements";
const th = "px-6 py-3 text-xs font-semibold text-foreground uppercase tracking-wider";

/** Django's `sphere/panel/announcements/list.html`. */
export default function SphereAnnouncements({
  shell,
  chrome,
  announcements,
}: {
  shell: ShellProps;
  chrome: SphereChrome;
  announcements: Announcement[];
}) {
  const { t } = translator(shell.locale);
  const create = (
    <Link href={`${BASE}/create/`} className="btn btn-primary inline-flex items-center">
      <Icon icon={plusOutline} className="w-4 h-4 mr-2" />
      {t("New announcement")}
    </Link>
  );
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="sphere-settings"
      title={t("Organization announcements")}
      subtitle={shell.sphereName}
      actions={
        <a href={`${BASE}/create/`} className="btn btn-primary px-4 py-2 text-sm">
          <Icon icon={plusOutline} className="w-4 h-4" />
          <span className="btn-label">{t("New announcement")}</span>
        </a>
      }
    >
      <TabShell tabs={sphereTabs("announcements", t)} label={t("Sphere settings sections")}>
        {announcements.length > 0 ? (
          <div className="card overflow-hidden">
            <table className="min-w-full divide-y divide-border">
              <caption className="sr-only">
                {t("Organization announcements for this sphere")}
              </caption>
              <thead className="bg-bg-tertiary">
                <tr>
                  <th scope="col" className={`${th} text-left`}>
                    {t("Title")}
                  </th>
                  <th scope="col" className={`${th} text-left`}>
                    {t("Status")}
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    {t("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {announcements.map((announcement) => (
                  <tr key={announcement.id} className="hover:bg-bg-tertiary">
                    <td className="px-6 py-4 text-sm font-medium text-foreground">
                      {announcement.title}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-foreground-secondary">
                      {announcement.isPublished ? t("Published") : t("Draft")}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                      <div role="group" aria-label={t("Row actions")}>
                        <Link
                          href={`${BASE}/${announcement.id}/edit/`}
                          className="text-primary hover:text-primary/80 mr-4 inline-flex items-center"
                        >
                          <Icon icon={pencilSquareOutline} className="w-4 h-4 mr-1" />
                          {t("Edit")}
                        </Link>
                        <Link
                          href={`${BASE}/${announcement.id}/do/delete/`}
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
            <p className="text-foreground-muted mb-3">{t("No announcements yet.")}</p>
            {create}
          </div>
        )}
      </TabShell>
    </PanelLayout>
  );
}
