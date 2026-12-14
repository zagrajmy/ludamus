import { router, usePage } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { ColumnList } from "../../generated/ColumnList";
import type { ListColumn } from "../../generated/ListColumn";
import type { ShellProps } from "../../layouts/Shell";

import { type PickedColumn, ColumnPicker } from "../../components/ColumnPicker";
import { Icon } from "../../components/Icon";
import { checkOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout, TabShell } from "../../layouts/Panel";
import { facilitatorTabs } from "./Facilitators";
import { proposalTabs } from "./Proposals";

/** Django's `panel/facilitator-columns.html` and `proposal-columns.html`: tick the columns a
 * list shows and order them top to bottom. */
export default function Columns({
  shell,
  chrome,
  list,
  chosen,
  available,
}: {
  shell: ShellProps;
  chrome: Chrome;
  list: ColumnList;
  chosen: ListColumn[];
  available: ListColumn[];
}) {
  const { t } = translator(shell.locale);
  const errors = (usePage().props.errors ?? {}) as Record<string, string | undefined>;
  const [rows, setRows] = useState<PickedColumn[]>([
    ...chosen.map((column) => ({ ...column, shown: true })),
    ...available.map((column) => ({ ...column, shown: false })),
  ]);
  const [busy, setBusy] = useState(false);
  const base = `/panel/event/${chrome.event.slug}/${list}`;
  const facilitators = list === "facilitators";
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    router.post(
      `${base}/columns/`,
      { columns: rows.filter((row) => row.shown).map((row) => row.key) },
      {
        preserveState: true,
        onStart: () => setBusy(true),
        onFinish: () => setBusy(false),
      },
    );
  };
  const save = (
    <button
      type="submit"
      form="columns-form"
      className="btn btn-primary px-4 py-2 text-sm"
      disabled={busy}
    >
      <Icon icon={checkOutline} className="w-4 h-4" />
      <span className="btn-label">{t("Save")}</span>
    </button>
  );
  const tabs = (facilitators ? facilitatorTabs(t, base, "list") : proposalTabs(t, base)).map(
    (tab) => ({ ...tab, active: tab.key === "columns" }),
  );
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active={facilitators ? "facilitators" : "proposals"}
      title={facilitators ? t("Facilitator columns") : t("Proposal columns")}
      subtitle={`${chrome.event.name} · ${facilitators ? t("Facilitators") : t("Proposals")}`}
      actions={save}
    >
      <TabShell tabs={tabs}>
        <form id="columns-form" method="post" onSubmit={submit} className="max-w-2xl">
          <div className="card">
            <div className="card-body">
              <h3 className="text-lg font-semibold text-foreground mb-2">{t("Columns")}</h3>
              <p id="columns-help" className="text-sm text-foreground-muted mb-6">
                {facilitators
                  ? t(
                      "Tick the columns the facilitators list shows, and order them top to bottom. Organizers only.",
                    )
                  : t(
                      "Tick the columns the proposals list shows, and order them top to bottom. Organizers only.",
                    )}
              </p>
              {errors.__all__ !== undefined && (
                <div className="card p-4 mb-6 text-sm text-danger" role="alert">
                  {errors.__all__}
                </div>
              )}
              <ColumnPicker rows={rows} setRows={setRows} t={t} describedBy="columns-help" />
            </div>
          </div>
        </form>
      </TabShell>
    </PanelLayout>
  );
}
