import type { FeedItem } from "../components/FeedCard";
import type { Announcement } from "../generated/Announcement";

import { FeedGrid } from "../components/FeedCard";
import { Icon } from "../components/Icon";
import { calendarDaysOutline, plusOutline } from "../components/icons";
import { translator } from "../i18n";
import { Shell, type ShellProps } from "../layouts/Shell";

type Props = {
  shell: ShellProps;
  announcements: Announcement[];
  upcoming: FeedItem[];
  past: FeedItem[];
  canCreateEncounter: boolean;
  showHidden: boolean;
};

function CreateEncounter({ label, className = "" }: { label: string; className?: string }) {
  return (
    <a href="/encounters/create/" className={`btn btn-primary ${className}`}>
      <Icon icon={plusOutline} className="w-4 h-4" />
      {label}
    </a>
  );
}

export default function Feed({
  shell,
  announcements,
  upcoming,
  past,
  canCreateEncounter,
  showHidden,
}: Props) {
  const { t } = translator(shell.locale);
  const create = canCreateEncounter ? <CreateEncounter label={t("Create Encounter")} /> : null;
  return (
    <Shell shell={shell}>
      {announcements.length > 0 && (
        <section id="announcements" className="mb-12" aria-labelledby="announcements-heading">
          <h2 id="announcements-heading" className="text-2xl font-bold mb-6 text-foreground">
            {t("Organization announcements")}
          </h2>
          <div className="space-y-4">
            {announcements.map((announcement) => (
              <article key={announcement.id} className="card p-6">
                <h3 className="text-lg font-semibold text-foreground mb-2">{announcement.title}</h3>
                <p className="text-foreground-secondary whitespace-pre-line">
                  {announcement.content}
                </p>
              </article>
            ))}
          </div>
        </section>
      )}
      <div id="events">
        {upcoming.length > 0 || past.length > 0 ? (
          <>
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-2xl font-bold text-foreground">{t("Upcoming")}</h2>
              {create}
            </div>
            {upcoming.length > 0 ? (
              <FeedGrid items={upcoming} showHidden={showHidden} className="mb-12" />
            ) : (
              <p className="text-sm text-foreground-muted py-4 mb-8">{t("Nothing coming up.")}</p>
            )}
            {past.length > 0 && (
              <>
                <h2 className="text-2xl font-bold mb-6 text-foreground">{t("Past")}</h2>
                <FeedGrid items={past} showHidden={showHidden} />
              </>
            )}
          </>
        ) : (
          <div className="text-center py-16">
            <div className="text-foreground-muted">
              <div className="mb-4">
                <Icon icon={calendarDaysOutline} className="w-16 h-16 mx-auto opacity-50" />
              </div>
              <p className="text-xl font-medium mb-2">{t("Nothing scheduled yet")}</p>
              <p className="text-sm">
                {t("There are no upcoming events or public encounters. Please check back later!")}
              </p>
            </div>
            {canCreateEncounter && (
              <CreateEncounter label={t("Create Encounter")} className="mt-6" />
            )}
          </div>
        )}
      </div>
    </Shell>
  );
}
