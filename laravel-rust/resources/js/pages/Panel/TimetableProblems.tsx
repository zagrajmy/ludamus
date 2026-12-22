import { Link } from "@inertiajs/react";

import type { TimetableConflict as Conflict } from "../../generated/TimetableConflict";
import type { TimetableConflictKind as Kind } from "../../generated/TimetableConflictKind";
import type { TimetableViolation as Violation } from "../../generated/TimetableViolation";
import type { ShellProps } from "../../layouts/Shell";

import { Icon } from "../../components/Icon";
import { exclamationTriangleOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout, TabShell } from "../../layouts/Panel";
import { timetableTabs } from "../../timetable-tabs";
import { conflictText } from "./Timetable";

const KIND_LABELS: Record<Kind, string> = {
  space_overlap: "Room overlaps",
  facilitator_overlap: "Facilitator overlaps",
  capacity_exceeded: "Capacity exceeded",
};

/** Django's `panel/timetable-problems.html`: every clash by kind, then off-offer placements. */
export default function TimetableProblems({
  shell,
  chrome,
  groups,
  violations,
}: {
  shell: ShellProps;
  chrome: Chrome;
  groups: Conflict[][];
  violations: Violation[];
}) {
  const { t, n } = translator(shell.locale);
  const slug = chrome.event.slug;
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="timetable"
      title={t("Problems")}
      subtitle={chrome.event.name}
    >
      <TabShell tabs={timetableTabs(t, slug, "problems")}>
        <section className="mb-8" aria-labelledby="problems-conflicts">
          <h2 id="problems-conflicts" className="text-base font-semibold mb-3">
            {t("Conflicts")}
          </h2>
          {groups.length === 0 ? (
            <p className="text-sm text-success">{t("No conflicts.")}</p>
          ) : (
            groups.map((conflicts) => {
              const kind = conflicts[0]?.kind ?? "space_overlap";
              return (
                <section
                  key={kind}
                  className="mb-4 border border-danger-light bg-danger-bg rounded-lg p-4"
                  aria-labelledby={`problems-conflicts-${kind}`}
                >
                  <h3
                    id={`problems-conflicts-${kind}`}
                    className="flex items-center gap-2 text-sm font-medium text-foreground-secondary mb-2"
                  >
                    <Icon icon={exclamationTriangleOutline} className="w-4 h-4 text-danger" />
                    {t(KIND_LABELS[kind])}{" "}
                    <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-full text-xs font-medium bg-danger text-white">
                      {conflicts.length}
                    </span>{" "}
                  </h3>
                  <ul className="space-y-2 pl-6">
                    {conflicts.map((conflict, index) => (
                      // oxlint-disable-next-line react/no-array-index-key
                      <li key={index} className="text-sm text-foreground-secondary">
                        {conflict.subjectTitle} — {conflictText(conflict, t, n)}
                        {conflict.track !== null && (
                          <span className="text-foreground-muted">
                            {" "}
                            ({t("track:")} {conflict.track})
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })
          )}
        </section>
        <section aria-labelledby="problems-outside-offered">
          <h2 id="problems-outside-offered" className="text-base font-semibold mb-3">
            {t("Sessions outside the times they offered")}
          </h2>
          {violations.length === 0 ? (
            <p className="text-sm text-success">
              {t("Every scheduled session sits inside a time its facilitator offered.")}
            </p>
          ) : (
            <div className="space-y-2">
              {violations.map((violation) => (
                <div
                  key={violation.sessionId}
                  className="border border-warning bg-warning-bg rounded-lg p-3"
                >
                  <div className="flex items-start gap-2">
                    <span className="text-warning mt-0.5">⏰</span>
                    <div className="flex-1 min-w-0">
                      <h3 className="text-sm font-medium text-warning-text">{violation.title}</h3>
                      <div className="text-xs text-warning mt-0.5">{violation.scheduled}</div>
                      <div className="text-xs text-foreground-muted mt-1">
                        {t("Offered times:")}
                      </div>
                      <ul className="text-xs text-foreground-muted ml-3 list-disc">
                        {violation.offered.map((label) => (
                          <li key={label}>{label}</li>
                        ))}
                      </ul>
                      {violation.track !== null && (
                        <div className="text-xs text-foreground-muted mt-1">
                          {t("Track:")} {violation.track}
                          {violation.managers.length > 0 && (
                            <>
                              {" "}
                              ({t("managed by:")}{" "}
                              <span data-ph-mask>{violation.managers.join(", ")}</span>)
                            </>
                          )}
                        </div>
                      )}
                      <Link
                        className="inline-block mt-2 text-xs underline text-warning hover:text-warning-text"
                        href={`/panel/event/${slug}/timetable/`}
                      >
                        {t("Open in Schedule")}
                      </Link>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </TabShell>
    </PanelLayout>
  );
}
