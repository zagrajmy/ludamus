import { useState } from "react";

import type { TimetableDay as Day } from "../../generated/TimetableDay";
import type { ShellProps } from "../../layouts/Shell";

import { translator } from "../../i18n";
import { type Chrome, PanelLayout, TabShell } from "../../layouts/Panel";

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
  const [selected, setSelected] = useState<number | null>(null);
  const chosen = days.flatMap((day) => day.sessions).find((session) => session.id === selected);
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
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
            {chosen !== undefined && (
              <div className="card w-full lg:w-72 flex-none p-3">
                <div className="flex items-center justify-between mb-3">
                  <button
                    type="button"
                    className="text-sm text-foreground-muted hover:text-foreground"
                    onClick={() => setSelected(null)}
                  >
                    ← {t("Back")}
                  </button>
                  <h3 className="font-semibold text-foreground text-sm">{t("Session details")}</h3>
                </div>
                <div className="mb-3 font-medium text-foreground">{chosen.title}</div>
                <a
                  href={`/panel/event/${chrome.event.slug}/proposals/${chosen.id}/`}
                  className="btn btn-secondary btn-sm"
                >
                  {t("View proposal")}
                </a>
              </div>
            )}
            <div className="min-w-0 flex-1 space-y-6">
              {days.map((day) => (
                <section key={day.label} aria-label={day.label}>
                  <h3 className="text-sm font-semibold text-foreground mb-2">{day.label}</h3>
                  <ul className="divide-y divide-border rounded-lg border border-border">
                    {day.sessions.map((session) => (
                      <li key={session.id}>
                        <button
                          type="button"
                          aria-pressed={session.id === selected}
                          className="flex w-full flex-wrap gap-x-4 px-4 py-2 text-left text-sm hover:bg-bg-tertiary"
                          onClick={() => setSelected(session.id)}
                        >
                          <span className="tabular-nums text-foreground-muted">{session.time}</span>
                          <span className="font-medium text-foreground">{session.title}</span>
                          {session.room !== null && (
                            <span className="text-foreground-muted">{session.room}</span>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          </div>
        )}
      </TabShell>
    </PanelLayout>
  );
}
