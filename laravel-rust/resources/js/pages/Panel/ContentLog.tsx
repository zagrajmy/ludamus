import { router } from "@inertiajs/react";
import { useState } from "react";

import type { ChangeLogEntry } from "../../generated/ChangeLogEntry";
import type { ShellProps } from "../../layouts/Shell";

import { ChangeLogTable } from "../../components/ChangeLogTable";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout } from "../../layouts/Panel";

/** Django's `panel/content-log.html`: the event's session edits, each latest one revertible. */
export default function ContentLog({
  shell,
  chrome,
  sessions,
  facilitators,
}: {
  shell: ShellProps;
  chrome: Chrome;
  sessions: ChangeLogEntry[];
  facilitators: ChangeLogEntry[];
}) {
  const { t, tc } = translator(shell.locale);
  const [reverting, setReverting] = useState<ChangeLogEntry | null>(null);
  const labels = {
    time: t("Time"),
    user: t("User"),
    changes: t("Changes"),
    actions: t("Actions"),
    revert: t("Revert"),
  };
  const base = `/panel/event/${chrome.event.slug}/proposals/log`;
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="proposals"
      title={t("Content Activity Log")}
      subtitle={chrome.event.name}
    >
      <div className="panel-bleed">
        <h2 className="text-lg font-semibold text-foreground mb-4 max-sm:px-3">
          {t("Session changes")}
        </h2>
        <ChangeLogTable
          entries={sessions}
          itemHeader={tc("table column", "Session")}
          emptyText={t("No entries in the log.")}
          labels={labels}
          onRevert={setReverting}
        />
        {facilitators.length > 0 && (
          <>
            <h2 className="text-lg font-semibold text-foreground mt-10 mb-4 max-sm:px-3">
              {t("Facilitator changes")}
            </h2>
            <ChangeLogTable
              entries={facilitators}
              itemHeader={t("Facilitator")}
              emptyText=""
              labels={labels}
            />
          </>
        )}
      </div>
      <ConfirmDialog
        open={reverting !== null}
        message={t("Are you sure you want to revert this change?")}
        labels={{ title: t("Please confirm"), cancel: t("Cancel"), confirm: t("Revert") }}
        onClose={() => setReverting(null)}
        onConfirm={() => {
          if (reverting !== null) router.post(`${base}/${reverting.id}/revert/`);
        }}
      />
    </PanelLayout>
  );
}
