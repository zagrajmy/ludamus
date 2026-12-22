import { Link } from "@inertiajs/react";

import type { ImportIntegration } from "../../generated/ImportIntegration";
import type { ImportSummaryRow } from "../../generated/ImportSummaryRow";
import type { ShellProps } from "../../layouts/Shell";

import { Icon } from "../../components/Icon";
import { arrowPathOutline, checkOutline, xMarkOutline } from "../../components/icons";
import { ImportShell } from "../../components/ImportShell";
import { translator } from "../../i18n";
import { type Chrome } from "../../layouts/Panel";

const head =
  "px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-foreground-muted";

function Status({ row, t }: { row: ImportSummaryRow; t: (msgid: string) => string }) {
  if (row.status === "confirmed") {
    return (
      <span className="inline-flex items-center gap-1 text-success" title={t("Confirmed")}>
        <Icon icon={checkOutline} className="w-4 h-4" />
        <span className="sr-only">{t("Confirmed")}</span>
      </span>
    );
  }
  if (row.status === "ignored") {
    return (
      <span className="inline-flex items-center gap-1 text-foreground-muted" title={t("Ignored")}>
        <Icon icon={xMarkOutline} className="w-4 h-4" />
        <span className="sr-only">{t("Ignored")}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-foreground-muted" title={t("Unconfirmed")}>
      <span aria-hidden="true">•</span>
      <span className="sr-only">{t("Unconfirmed")}</span>
    </span>
  );
}

/** Django's `panel/import.html`: every form question with what it maps to. */
export default function Import({
  shell,
  chrome,
  integration,
  summaryRows,
}: {
  shell: ShellProps;
  chrome: Chrome;
  integration: ImportIntegration | null;
  summaryRows: ImportSummaryRow[];
}) {
  const { t } = translator(shell.locale);
  return (
    <ImportShell shell={shell} chrome={chrome} integration={integration} tab="proposal">
      {(_, base) =>
        summaryRows.length > 0 ? (
          <div className="card max-w-4xl overflow-x-auto">
            <table className="min-w-full divide-y divide-border">
              <thead className="bg-bg-tertiary">
                <tr>
                  <th scope="col" className={head}>
                    {t("Status")}
                  </th>
                  <th scope="col" className={head}>
                    {t("Question")}
                  </th>
                  <th scope="col" className={head}>
                    {t("Mapping")}
                  </th>
                  <th scope="col" className={head}>
                    {t("Details")}
                  </th>
                  <th
                    scope="col"
                    className="px-4 py-3 text-right text-xs font-medium uppercase tracking-wider text-foreground-muted"
                  >
                    {t("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border bg-bg-secondary">
                {summaryRows.map((row) => (
                  <tr key={row.index} className="hover:bg-bg-tertiary">
                    <td className="whitespace-nowrap px-4 py-3 text-sm">
                      <Status row={row} t={t} />
                    </td>
                    <td className="px-4 py-3 text-sm font-medium text-foreground">
                      {row.question}
                    </td>
                    <td className="px-4 py-3 text-sm text-foreground-secondary">
                      {row.mapping === "" ? (
                        <span className="text-foreground-muted">—</span>
                      ) : (
                        row.mapping
                      )}
                    </td>
                    <td className="px-4 py-3 text-sm text-foreground-secondary">{row.details}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-right text-sm font-medium">
                      <Link
                        href={`${base}/review/?edit=${row.index}`}
                        aria-label={t("Edit mapping for %(question)s", { question: row.question })}
                        className="text-primary hover:text-primary/80"
                      >
                        {t("Edit")}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="card p-8 text-center">
            <p className="mb-4 text-foreground-muted">
              {t("No source questions found yet. Open the Import run tab to fetch the form.")}
            </p>
            <Link href={`${base}/run/`} className="btn btn-secondary inline-flex items-center">
              <Icon icon={arrowPathOutline} className="w-4 h-4 mr-1" />
              {t("Go to Import run")}
            </Link>
          </div>
        )
      }
    </ImportShell>
  );
}
