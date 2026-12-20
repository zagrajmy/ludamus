import { useState } from "react";

import type { ExportList } from "../../generated/ExportList";
import type { ListColumn } from "../../generated/ListColumn";
import type { ShellProps } from "../../layouts/Shell";

import { type PickedColumn, ColumnPicker } from "../../components/ColumnPicker";
import { Icon } from "../../components/Icon";
import { arrowDownTrayOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout, TabShell } from "../../layouts/Panel";
import { facilitatorTabs } from "./Facilitators";
import { proposalTabs } from "./Proposals";

/** Django's `panel/list-export.html`: tick the columns the file gets and download every row
 * the list's filters match. The form is a GET back to this page; the filters ride along. */
export default function ListExport({
  shell,
  chrome,
  list,
  chosen,
  available,
  hidden,
  error,
}: {
  shell: ShellProps;
  chrome: Chrome;
  list: ExportList;
  chosen: ListColumn[];
  available: ListColumn[];
  hidden: [string, string][];
  error: string | null;
}) {
  const { t } = translator(shell.locale);
  const [rows, setRows] = useState<PickedColumn[]>([
    ...chosen.map((column) => ({ ...column, shown: true })),
    ...available.map((column) => ({ ...column, shown: false })),
  ]);
  const base = `/panel/event/${chrome.event.slug}/${list}`;
  const facilitators = list === "facilitators";
  const search = new URLSearchParams(hidden).toString();
  const query = search === "" ? "" : `?${search}`;
  const download = (
    <button type="submit" form="export-form" className="btn btn-primary px-4 py-2 text-sm">
      <Icon icon={arrowDownTrayOutline} className="w-4 h-4" />
      <span className="btn-label">{t("Download .ods")}</span>
    </button>
  );
  const tabs = (
    facilitators ? facilitatorTabs(t, base, "list", query) : proposalTabs(t, base, query)
  ).map((tab) => ({ ...tab, active: tab.key === "export" }));
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active={facilitators ? "facilitators" : "proposals"}
      title={facilitators ? t("Export facilitators") : t("Export proposals")}
      subtitle={`${chrome.event.name} · ${facilitators ? t("Facilitators") : t("Proposals")}`}
      actions={download}
    >
      <TabShell tabs={tabs}>
        <form id="export-form" method="get" action={`${base}/export/`} className="max-w-2xl">
          <input type="hidden" name="columns" value="" />
          {hidden.map(([name, value]) => (
            <input key={`${name}=${value}`} type="hidden" name={name} value={value} />
          ))}
          <div className="card">
            <div className="card-body">
              <h3 className="text-lg font-semibold text-foreground mb-2">{t("Export")}</h3>
              <p id="export-help" className="text-sm text-foreground-muted mb-6">
                {facilitators
                  ? t(
                      "Tick the columns the file gets, and order them top to bottom. Every facilitator the list's current filters match is exported, not just the page on screen.",
                    )
                  : t(
                      "Tick the columns the file gets, and order them top to bottom. Every proposal the list's current filters match is exported, not just the page on screen.",
                    )}
              </p>
              {error !== null && (
                <div className="card p-4 mb-6 text-sm text-danger" role="alert">
                  {error}
                </div>
              )}
              <ColumnPicker rows={rows} setRows={setRows} t={t} describedBy="export-help" />
            </div>
          </div>
        </form>
      </TabShell>
    </PanelLayout>
  );
}
