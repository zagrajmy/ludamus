import type { ChangeLogEntry } from "../../generated/ChangeLogEntry";
import type { ShellProps } from "../../layouts/Shell";

import { ChangeLogTable } from "../../components/ChangeLogTable";
import { HeaderCrumbs } from "../../components/HeaderCrumbs";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout, TabShell } from "../../layouts/Panel";

/** Django's `panel/item-history.html`: one proposal's or facilitator's change history tab. */
export default function ItemHistory({
  shell,
  chrome,
  kind,
  item,
  entries,
}: {
  shell: ShellProps;
  chrome: Chrome;
  kind: "proposal" | "facilitator";
  item: string;
  entries: ChangeLogEntry[];
}) {
  const { t } = translator(shell.locale);
  const proposal = kind === "proposal";
  const list = `/panel/event/${chrome.event.slug}/${proposal ? "proposals" : "facilitators"}/`;
  const here = shell.path.replace(/history\/?$/, "");
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active={proposal ? "proposals" : "facilitators"}
      title={item}
      subtitle={
        <HeaderCrumbs
          event={chrome.event}
          back={list}
          backLabel={proposal ? t("Proposals") : t("Facilitators")}
        />
      }
    >
      <TabShell
        tabs={[
          { key: "details", href: here, label: t("Details"), active: false },
          {
            key: "history",
            href: `${here}history/`,
            label: proposal ? t("History") : t("Change history"),
            active: true,
          },
        ]}
      >
        <ChangeLogTable
          entries={entries}
          emptyText={t("No changes recorded yet.")}
          labels={{
            time: t("Time"),
            user: t("User"),
            changes: t("Changes"),
            actions: t("Actions"),
            revert: t("Revert"),
          }}
        />
      </TabShell>
    </PanelLayout>
  );
}
