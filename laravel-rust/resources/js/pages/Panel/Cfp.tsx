import { router } from "@inertiajs/react";
import { useState } from "react";

import type { ShellProps } from "../../layouts/Shell";

import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Icon } from "../../components/Icon";
import { plusOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout, TabShell, cfpTabs } from "../../layouts/Panel";

type Category = {
  name: string;
  slug: string;
  accepted: number;
  proposals: number;
  status: "muted" | "upcoming" | "active";
  statusLabel: string;
  window: string | null;
  undeletable: string | null;
};

const BADGE = {
  muted: "bg-bg-tertiary text-foreground-muted",
  upcoming: "bg-info-bg text-info-text",
  active: "bg-success-bg text-success-text",
};

const th = "px-6 py-3 text-left text-xs font-medium text-foreground-muted uppercase tracking-wider";

/** Django's `panel/cfp.html`: the event's proposal categories. */
export default function Cfp({
  shell,
  chrome,
  categories,
}: {
  shell: ShellProps;
  chrome: Chrome;
  categories: Category[];
}) {
  const { t, tc } = translator(shell.locale);
  const [pending, setPending] = useState<string | null>(null);
  const base = `/panel/event/${chrome.event.slug}/cfp`;
  const create = (
    <a href={`${base}/create/`} className="btn btn-primary">
      <Icon icon={plusOutline} className="w-4 h-4" />
      <span className="btn-label">{t("New Category")}</span>
    </a>
  );
  const tabs = cfpTabs(chrome.event.slug, "types", t);
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="session-config"
      title={t("Session configuration")}
      subtitle={`${chrome.event.name} · ${t("Categories")}`}
      actions={create}
    >
      <TabShell tabs={tabs}>
        {categories.length > 0 ? (
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="min-w-full divide-y divide-border">
              <thead className="bg-bg-tertiary">
                <tr>
                  <th scope="col" className={th}>
                    {tc("place", "Name")}
                  </th>
                  <th scope="col" className={th}>
                    {t("Accepted")}
                  </th>
                  <th scope="col" className={th}>
                    {t("Submission window")}
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    {t("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="bg-bg-secondary divide-y divide-border">
                {categories.map((category) => (
                  <tr key={category.slug} className="hover:bg-bg-tertiary">
                    <td className="px-6 py-4 text-sm font-medium text-foreground max-w-xs truncate">
                      {category.name}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-foreground-muted">
                      {category.accepted} / {category.proposals}
                    </td>
                    <td className="px-6 py-4 text-sm text-foreground-muted">
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${BADGE[category.status]}`}
                      >
                        {category.statusLabel}
                      </span>
                      {category.window !== null && <span className="ml-2">{category.window}</span>}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                      <a
                        href={`${base}/${category.slug}/`}
                        className="text-primary hover:text-primary/80 mr-4"
                      >
                        {t("Configure")}
                      </a>
                      {category.undeletable !== null ? (
                        <span className="text-sm text-foreground-muted">
                          {category.undeletable}
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setPending(category.slug)}
                          className="text-sm text-danger hover:text-danger/80"
                        >
                          {t("Delete")}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="card p-8 text-center">
            <p className="text-foreground-muted mb-4">
              {t("No categories yet. Add a category to allow facilitators to submit proposals.")}
            </p>
            {create}
          </div>
        )}
      </TabShell>
      <ConfirmDialog
        open={pending !== null}
        message={t("Are you sure you want to delete this category?")}
        labels={{ title: t("Please confirm"), cancel: t("Cancel"), confirm: t("Confirm") }}
        onClose={() => setPending(null)}
        onConfirm={() => {
          if (pending) router.post(`${base}/${pending}/do/delete`);
        }}
      />
    </PanelLayout>
  );
}
