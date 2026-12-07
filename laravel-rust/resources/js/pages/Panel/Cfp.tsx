import { router } from "@inertiajs/react";
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog";
import { useState } from "react";

import type { ShellProps } from "../../layouts/Shell";

import { Icon } from "../../components/Icon";
import { exclamationTriangleOutline, plusOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout, TabShell } from "../../layouts/Panel";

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
  const tabs = [
    { key: "types", href: `${base}/`, label: t("Categories"), active: true },
    {
      key: "host",
      href: `${base}/personal-data/`,
      label: t("Personal data fields"),
      active: false,
    },
    { key: "session", href: `${base}/session-fields/`, label: t("Session fields"), active: false },
  ];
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
      <AlertDialog
        open={pending !== null}
        onOpenChange={(open) => (open ? undefined : setPending(null))}
      >
        <AlertDialogBackdrop className="fixed inset-0 z-40 bg-black/50" />
        <AlertDialogContent className="fixed left-1/2 top-1/3 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 rounded-xl border border-border bg-bg-secondary p-0 shadow-(--shadow-elevated)">
          <div className="flex items-start gap-3 px-6 py-4">
            <span className="mt-0.5 flex-shrink-0 text-danger">
              <Icon icon={exclamationTriangleOutline} className="w-6 h-6" />
            </span>
            <div>
              <AlertDialogTitle className="font-semibold text-foreground text-base">
                {t("Please confirm")}
              </AlertDialogTitle>
              <AlertDialogDescription className="mt-1 text-sm text-foreground-secondary text-pretty">
                {t("Are you sure you want to delete this category?")}
              </AlertDialogDescription>
            </div>
          </div>
          <div className="flex justify-end gap-2 px-6 pb-4">
            <AlertDialogClose className="btn btn-secondary">{t("Cancel")}</AlertDialogClose>
            <AlertDialogClose
              className="btn btn-danger"
              onClick={() => {
                if (pending) router.post(`${base}/${pending}/do/delete`);
              }}
            >
              {t("Delete")}
            </AlertDialogClose>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </PanelLayout>
  );
}
