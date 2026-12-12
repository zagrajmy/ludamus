import { Link } from "@inertiajs/react";

import type { PanelAnnouncement as Announcement } from "../generated/PanelAnnouncement";

import { CsrfField } from "../components/CsrfField";
import { translator } from "../i18n";
import { Shell, type ShellProps } from "../layouts/Shell";

const BASE = "/multiverse/panel/announcements";

/** Django's `sphere/panel/announcements/delete.html`: a native form, so the delete is sent
 * whatever the browser does next. */
export default function SphereAnnouncementDelete({
  shell,
  announcement,
}: {
  shell: ShellProps;
  announcement: Announcement;
}) {
  const { t } = translator(shell.locale);
  return (
    <Shell shell={shell}>
      <header className="mb-6">
        <h1 className="text-xl font-bold text-foreground">{t("Delete announcement")}</h1>
        <p className="mt-1 text-foreground-muted text-sm">{announcement.title}</p>
      </header>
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
            <button type="submit" className="btn btn-danger">
              {t("Delete")}
            </button>
          </div>
        </form>
      </div>
    </Shell>
  );
}
