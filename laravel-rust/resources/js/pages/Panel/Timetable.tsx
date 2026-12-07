import type { ShellProps } from "../../layouts/Shell";

import { translator } from "../../i18n";
import { type Chrome, PanelLayout, TabShell } from "../../layouts/Panel";

type Placed = { id: number; title: string; time: string; room: string | null };

type Day = { label: string; sessions: Placed[] };

/** The schedule tab of Django's `panel/timetable.html`, as a day-by-day list of placed sessions. */
export default function Timetable({
  shell,
  chrome,
  days,
}: {
  shell: ShellProps;
  chrome: Chrome;
  days: Day[];
}) {
  const { t } = translator(shell.locale);
  const base = `/panel/event/${chrome.event.slug}/timetable`;
  const tabs = [
    { key: "timetable", href: `${base}/`, label: t("Schedule"), active: true },
    { key: "log", href: `${base}/log/`, label: t("Activity Log"), active: false },
    { key: "overview", href: `${base}/overview/`, label: t("Organizer Overview"), active: false },
    { key: "problems", href: `${base}/problems/`, label: t("Problems"), active: false },
    {
      key: "confirmations",
      href: `${base}/confirmations/`,
      label: t("Confirmations"),
      active: false,
    },
  ];
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="timetable"
      title={t("Schedule")}
      subtitle={chrome.event.name}
    >
      <TabShell tabs={tabs}>
        {days.length === 0 ? (
          <p className="text-sm text-foreground-muted">{t("No sessions scheduled yet.")}</p>
        ) : (
          <div className="space-y-6">
            {days.map((day) => (
              <section key={day.label} aria-label={day.label}>
                <h3 className="text-sm font-semibold text-foreground mb-2">{day.label}</h3>
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {day.sessions.map((session) => (
                    <li key={session.id} className="flex flex-wrap gap-x-4 px-4 py-2 text-sm">
                      <span className="tabular-nums text-foreground-muted">{session.time}</span>
                      <span className="font-medium text-foreground">{session.title}</span>
                      {session.room !== null && (
                        <span className="text-foreground-muted">{session.room}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </TabShell>
    </PanelLayout>
  );
}
