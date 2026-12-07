import type { ShellProps } from "../../layouts/Shell";

import { Icon, type IconData } from "../../components/Icon";
import {
  buildingOfficeOutline,
  calendarOutline,
  documentTextOutline,
  usersOutline,
} from "../../components/icons";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout } from "../../layouts/Panel";

type Stats = {
  pending: number;
  scheduled: number;
  proposals: number;
  hosts: number;
  rooms: number;
};

const TONES = {
  blue: ["bg-blue-100 dark:bg-blue-100/20", "text-blue-600 dark:text-blue-400"],
  purple: ["bg-purple-100 dark:bg-purple-100/20", "text-purple-600 dark:text-purple-400"],
  green: ["bg-green-100 dark:bg-green-100/20", "text-green-600 dark:text-green-400"],
  yellow: ["bg-yellow-100 dark:bg-yellow-100/20", "text-yellow-600 dark:text-yellow-400"],
} as const;

/** Django's `components/dashboard_card.html`. */
function DashboardCard({
  href,
  label,
  value,
  icon,
  tone,
  note,
}: {
  href: string;
  label: string;
  value: number;
  icon: IconData;
  tone: keyof typeof TONES;
  note?: string;
}) {
  const [frame, glyph] = TONES[tone];
  return (
    <a
      href={href}
      className="card p-4 lg:p-6 block ring-offset-[.5px] ring-offset-background hover:ring-1 hover:ring-neutral-200 dark:hover:ring-neutral-600 duration-100"
    >
      <div className="flex items-center justify-between">
        <div>
          <p className="text-xs lg:text-sm text-foreground-muted">{label}</p>
          <p className="text-2xl lg:text-3xl font-bold text-foreground">{value}</p>
        </div>
        <div
          className={`w-10 h-10 lg:w-12 lg:h-12 rounded-lg flex items-center justify-center ${frame}`}
        >
          <Icon icon={icon} className={`w-5 h-5 lg:w-6 lg:h-6 ${glyph}`} />
        </div>
      </div>
      {note !== undefined && (
        <p className="text-xs lg:text-sm text-green-600 mt-2 hidden sm:block">{note}</p>
      )}
    </a>
  );
}

/** Django's `panel/index.html`: the event's four counts. */
export default function Dashboard({
  shell,
  chrome,
  stats,
}: {
  shell: ShellProps;
  chrome: Chrome;
  stats: Stats;
}) {
  const { t } = translator(shell.locale);
  const base = `/panel/event/${chrome.event.slug}`;
  const note = t("%(scheduled)s scheduled, %(pending)s pending")
    .replace("%(scheduled)s", String(stats.scheduled))
    .replace("%(pending)s", String(stats.pending));
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="index"
      title={t("Dashboard")}
      subtitle={`${chrome.event.name} - ${t("Overview")}`}
    >
      <div className="p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:gap-4">
          <DashboardCard
            href={`${base}/timetable/`}
            label={t("All Sessions")}
            value={stats.pending + stats.scheduled}
            icon={calendarOutline}
            tone="blue"
            note={note}
          />
          <DashboardCard
            href={`${base}/facilitators/`}
            label={t("Facilitators")}
            value={stats.hosts}
            icon={usersOutline}
            tone="purple"
          />
          <DashboardCard
            href={`${base}/venues/`}
            label={t("Rooms")}
            value={stats.rooms}
            icon={buildingOfficeOutline}
            tone="green"
          />
          <DashboardCard
            href={`${base}/proposals/`}
            label={t("Proposals")}
            value={stats.proposals}
            icon={documentTextOutline}
            tone="yellow"
          />
        </div>
      </div>
    </PanelLayout>
  );
}
