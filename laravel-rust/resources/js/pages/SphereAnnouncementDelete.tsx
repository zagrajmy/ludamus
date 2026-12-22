import { Link } from "@inertiajs/react";

import type { PanelAnnouncement as Announcement } from "../generated/PanelAnnouncement";

import { CsrfField } from "../components/CsrfField";
import { translator } from "../i18n";
import { PanelLayout, type SphereChrome } from "../layouts/Panel";
import { type ShellProps } from "../layouts/Shell";
import { Button } from "../tessera/Button";

const BASE = "/multiverse/panel/announcements";

/** Django's `sphere/panel/announcements/delete.html`: a native form, so the delete is sent
 * whatever the browser does next. */
export default function SphereAnnouncementDelete({
  shell,
  chrome,
  announcement,
}: {
  shell: ShellProps;
  chrome: SphereChrome;
  announcement: Announcement;
}) {
  const { t } = translator(shell.locale);
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="sphere-settings"
      title={t("Delete announcement")}
      subtitle={announcement.title}
      actions={false}
    >
      <div className="panel-bleed">
        <div className="card card-body max-w-xl">
          <p className="text-foreground-secondary mb-4">
            {t('Are you sure you want to delete announcement "%(title)s"?', {
              title: announcement.title,
            })}
          </p>
          <form method="post" action={`${BASE}/${announcement.id}/do/delete/`}>
            <CsrfField />
            <div className="flex justify-end gap-2">
              <Link href={`${BASE}/`} className="btn btn-secondary">
                {t("Cancel")}
              </Link>
              <Button variant="danger" size="btn">
                {t("Delete")}
              </Button>
            </div>
          </form>
        </div>
      </div>
    </PanelLayout>
  );
}
