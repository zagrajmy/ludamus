import { router } from "@inertiajs/react";
import { useState } from "react";

import type { Named } from "../../generated/Named";
import type { TimetableLogEntry as Entry } from "../../generated/TimetableLogEntry";
import type { ShellProps } from "../../layouts/Shell";

import { translator } from "../../i18n";
import { type Chrome, PanelLayout, TabShell } from "../../layouts/Panel";
import { Button } from "../../tessera/Button";
import { ConfirmDialog } from "../../tessera/Dialog";
import { Select } from "../../tessera/Select";
import { timetableTabs } from "../../timetable-tabs";

const th = "py-2 pr-4 font-medium text-foreground-secondary";

/** Django's `panel/timetable-log.html`: every placement, removal and revert, newest first. */
export default function TimetableLog({
  shell,
  chrome,
  entries,
  spaces,
  space,
}: {
  shell: ShellProps;
  chrome: Chrome;
  entries: Entry[];
  spaces: Named[];
  space: number | null;
}) {
  const { t, tc } = translator(shell.locale);
  const slug = chrome.event.slug;
  const base = `/panel/event/${slug}/timetable`;
  const [pending, setPending] = useState<number | null>(null);
  const actionLabel = (entry: Entry) => {
    switch (entry.action) {
      case "assign":
        return <span className="text-success-text font-medium">{t("Assigned")}</span>;
      case "unassign":
        return <span className="text-danger-text font-medium">{t("Removed")}</span>;
      case "revert":
        return <span className="text-warning-text font-medium">{t("Reverted")}</span>;
      default:
        return null;
    }
  };
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="timetable"
      title={t("Schedule Activity Log")}
      subtitle={chrome.event.name}
    >
      <TabShell tabs={timetableTabs(t, slug, "log")}>
        <form method="get" className="mb-4 flex flex-wrap gap-3 items-end">
          <div>
            <label htmlFor="space-filter" className="block text-xs text-foreground-muted mb-1">
              {t("Room")}
            </label>
            <Select
              bare
              id="space-filter"
              name="space"
              defaultValue={space ?? ""}
              onChange={(event) => event.currentTarget.form?.requestSubmit()}
              className="text-sm border border-border rounded-lg px-3 py-1.5 bg-bg-secondary text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
            >
              <option value="">{t("All")}</option>
              {spaces.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name}
                </option>
              ))}
            </Select>
          </div>
          {space !== null && (
            <a href={`${base}/log/`} className="text-xs text-foreground-muted hover:underline">
              {t("Clear filters")}
            </a>
          )}
        </form>
        {entries.length === 0 ? (
          <div className="text-sm text-foreground-muted">{t("No entries in the log.")}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="border-b border-border text-left">
                  <th className={th}>{t("Time")}</th>
                  <th className={th}>{t("User")}</th>
                  <th className={th}>{t("Action")}</th>
                  <th className={th}>{tc("table column", "Session")}</th>
                  <th className={th}>{t("Change")}</th>
                  <th className="py-2 font-medium text-foreground-secondary" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {entries.map((entry) => (
                  <tr key={entry.id} className="hover:bg-bg-tertiary">
                    <td className="py-2 pr-4 text-foreground-muted whitespace-nowrap">
                      {entry.time}
                    </td>
                    <td className="py-2 pr-4">{entry.user}</td>
                    <td className="py-2 pr-4">{actionLabel(entry)}</td>
                    <td className="py-2 pr-4">{entry.session}</td>
                    <td className="py-2 pr-4 text-foreground-secondary">{entry.change}</td>
                    <td className="py-2">
                      {entry.revertible && (
                        <Button
                          type="button"
                          variant="danger"
                          size="sm"
                          fullWidthMobile={false}
                          onClick={() => setPending(entry.id)}
                        >
                          {t("Revert")}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </TabShell>
      <ConfirmDialog
        open={pending !== null}
        message={t("Are you sure you want to revert this change?")}
        labels={{ title: t("Please confirm"), cancel: t("Cancel"), confirm: t("Revert") }}
        onClose={() => setPending(null)}
        onConfirm={() => {
          if (pending !== null) router.post(`${base}/do/revert/`, { log_pk: String(pending) });
        }}
      />
    </PanelLayout>
  );
}
