import type { TimetableCapacity as Capacity } from "../../generated/TimetableCapacity";
import type { TimetableHeatCell as Cell } from "../../generated/TimetableHeatCell";
import type { TimetableHeatDay as HeatDay } from "../../generated/TimetableHeatDay";
import type { TimetableTrackProgress as Track } from "../../generated/TimetableTrackProgress";
import type { ShellProps } from "../../layouts/Shell";

import { translator } from "../../i18n";
import { type Chrome, PanelLayout, TabShell } from "../../layouts/Panel";
import { timetableTabs } from "../../timetable-tabs";

const CELL_LOOK: Record<Cell, string> = {
  scheduled: "bg-info",
  conflict: "bg-danger",
  empty: "bg-neutral-200 dark:bg-neutral-700",
};
const stat = "bg-bg-tertiary border border-border rounded-md p-3";
const pill = "inline-flex items-center px-1.5 py-0.5 rounded-full text-xs font-medium";
const th = "py-2 pr-4 font-medium text-foreground-secondary";

/** Django's `panel/timetable-overview.html`: hours to fill, room occupancy, track progress. */
export default function TimetableOverview({
  shell,
  chrome,
  capacity,
  days,
  roomNames,
  tracks,
}: {
  shell: ShellProps;
  chrome: Chrome;
  capacity: Capacity;
  days: HeatDay[];
  roomNames: string[];
  tracks: Track[];
}) {
  const { t } = translator(shell.locale);
  const slug = chrome.event.slug;
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="timetable"
      title={t("Organizer Overview")}
      subtitle={chrome.event.name}
    >
      <TabShell tabs={timetableTabs(t, slug, "overview")}>
        <section className="mb-8">
          <h2 className="text-base font-semibold mb-3">{t("Hours to fill")}</h2>
          {capacity.total > 0 ? (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 max-w-2xl">
                <div className={stat}>
                  <div className="text-2xl font-semibold text-warning">{capacity.toFill}</div>
                  <div className="text-xs text-foreground-muted mt-0.5">{t("Hours to fill")}</div>
                </div>
                <div className={stat}>
                  <div className="text-2xl font-semibold">{capacity.scheduled}</div>
                  <div className="text-xs text-foreground-muted mt-0.5">{t("Scheduled hours")}</div>
                </div>
                <div className={stat}>
                  <div className="text-2xl font-semibold">{capacity.total}</div>
                  <div className="text-xs text-foreground-muted mt-0.5">{t("Capacity hours")}</div>
                </div>
                <div className={stat}>
                  <div className="text-2xl font-semibold">{capacity.roomCount}</div>
                  <div className="text-xs text-foreground-muted mt-0.5">{t("Rooms")}</div>
                </div>
              </div>
              <div className="mt-3 max-w-2xl flex items-center gap-2">
                <div className="flex-1 bg-neutral-200 rounded-full h-2">
                  <div
                    className="bg-info h-2 rounded-full"
                    style={{ width: `${Math.min(capacity.filledPct, 100)}%` }}
                  />
                </div>
                <span className="text-xs text-foreground-muted whitespace-nowrap">
                  {capacity.filledPct}% {t("filled")}
                </span>
              </div>
            </>
          ) : (
            <p className="text-sm text-foreground-muted">
              {t("Add rooms and time slots to see how many program-hours are left to fill.")}
            </p>
          )}
        </section>
        <section className="mb-8">
          <h2 className="text-base font-semibold mb-3">{t("Occupancy map")}</h2>
          {roomNames.length === 0 && (
            <p className="text-sm text-foreground-muted">{t("No rooms for this event.")}</p>
          )}
          {roomNames.length > 0 && days.length === 0 && (
            <p className="text-sm text-foreground-muted">{t("No time slots for this event.")}</p>
          )}
          {roomNames.length > 0 && days.length > 0 && (
            <>
              <div className="flex flex-wrap gap-6 overflow-x-auto">
                {days.map((day) => (
                  <div key={day.title}>
                    <div className="text-sm font-medium text-foreground-secondary mb-1">
                      {day.title}
                    </div>
                    <table className="border-collapse text-xs">
                      <thead>
                        <tr>
                          <th className="pr-2 text-neutral-400 font-normal" />
                          {roomNames.map((name, index) => (
                            // oxlint-disable-next-line react/no-array-index-key
                            <th
                              key={index}
                              className="px-0.5 pb-1 text-foreground-muted font-normal align-bottom"
                              title={name}
                            >
                              <div className="[writing-mode:vertical-lr] rotate-180 text-[10px] leading-tight max-h-20 overflow-hidden whitespace-nowrap">
                                {name.length > 12 ? `${name.slice(0, 11)}…` : name}
                              </div>
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {day.rows.map((row) => (
                          <tr key={row.time}>
                            <td className="pr-2 text-neutral-400 whitespace-nowrap">{row.time}</td>
                            {row.cells.map((cell, index) => (
                              // oxlint-disable-next-line react/no-array-index-key
                              <td key={index} className="px-0.5 py-0.5">
                                <div className={`w-4 h-3 rounded-sm ${CELL_LOOK[cell]}`} />
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}
              </div>
              <div className="mt-2 flex gap-4 text-xs text-foreground-muted">
                <span>
                  <span className={`inline-block w-3 h-3 rounded-sm mr-1 ${CELL_LOOK.empty}`} />
                  {t("Empty")}
                </span>
                <span>
                  <span className={`inline-block w-3 h-3 rounded-sm mr-1 ${CELL_LOOK.scheduled}`} />
                  {t("Scheduled")}
                </span>
                <span>
                  <span className={`inline-block w-3 h-3 rounded-sm mr-1 ${CELL_LOOK.conflict}`} />
                  {t("Conflict")}
                </span>
              </div>
            </>
          )}
        </section>
        <section>
          <h2 className="text-base font-semibold mb-3">{t("Track progress")}</h2>
          {tracks.length === 0 ? (
            <p className="text-sm text-foreground-muted">{t("No tracks for this event.")}</p>
          ) : (
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="border-b border-neutral-200 text-left">
                  <th className={th}>{t("Track")}</th>
                  <th className={th}>{t("Managed by")}</th>
                  <th className={th}>{t("Scheduled")}</th>
                  <th className="py-2 font-medium text-foreground-secondary">{t("Progress")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {tracks.map((track) => (
                  <tr key={track.id} className="hover:bg-bg-tertiary">
                    <td className="py-2 pr-4 font-medium">{track.name}</td>
                    <td className="py-2 pr-4 text-foreground-muted">
                      {track.managers.length > 0 ? (
                        <span data-ph-mask>{track.managers.join(", ")}</span>
                      ) : (
                        <span className="text-warning text-xs">{t("Unassigned")}</span>
                      )}
                    </td>
                    <td className="py-2 pr-4">
                      <span className="tabular-nums">
                        {track.scheduled}/{track.active}
                      </span>{" "}
                      <span className="inline-flex items-center gap-1 ml-1 align-middle">
                        {track.unassigned > 0 && (
                          <span
                            className={`${pill} bg-success-bg text-success-text`}
                            title={t("Accepted")}
                          >
                            {track.unassigned}
                          </span>
                        )}
                        {track.pending > 0 && (
                          <span
                            className={`${pill} bg-warning-bg text-warning-text`}
                            title={t("Pending")}
                          >
                            {track.pending}
                          </span>
                        )}
                        {track.rejected > 0 && (
                          <span
                            className={`${pill} bg-danger-bg text-danger-text`}
                            title={t("Rejected")}
                          >
                            {track.rejected}
                          </span>
                        )}
                        {track.onHold > 0 && (
                          <span
                            className={`${pill} bg-neutral-200 text-foreground-muted`}
                            title={t("On hold")}
                          >
                            {track.onHold}
                          </span>
                        )}
                      </span>
                    </td>
                    <td className="py-2">
                      <div className="flex items-center gap-2">
                        <div className="w-24 bg-neutral-200 rounded-full h-2">
                          <div
                            className="bg-primary h-2 rounded-full"
                            style={{ width: `${track.progressPct}%` }}
                          />
                        </div>
                        <span className="text-xs text-foreground-muted">{track.progressPct}%</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </TabShell>
    </PanelLayout>
  );
}
