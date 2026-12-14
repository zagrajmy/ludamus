import { router } from "@inertiajs/react";
import { useState } from "react";

import type { DiscountRuleRow } from "../../generated/DiscountRuleRow";
import type { ShellProps } from "../../layouts/Shell";

import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Icon } from "../../components/Icon";
import { plusOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout, TabShell, settingsTabs } from "../../layouts/Panel";

const th = "px-4 py-3 text-left text-sm font-medium text-foreground-secondary";

function AddLink({ href, label }: { href: string; label: string }) {
  return (
    <a href={href} className="btn btn-primary">
      <Icon icon={plusOutline} className="w-4 h-4" />
      <span className="btn-label">{label}</span>
    </a>
  );
}

/** Django's `panel/discount-rules.html`: the tiers the agenda sync gives program creators. */
export default function DiscountRules({
  shell,
  chrome,
  rules,
}: {
  shell: ShellProps;
  chrome: Chrome;
  rules: DiscountRuleRow[];
}) {
  const { t } = translator(shell.locale);
  const base = `/panel/event/${chrome.event.slug}/settings/discounts`;
  const [deleting, setDeleting] = useState<number | null>(null);
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="settings"
      title={t("Event Settings")}
      subtitle={chrome.event.name}
      actions={rules.length > 0 && <AddLink href={`${base}/create/`} label={t("Add rule")} />}
    >
      <TabShell tabs={settingsTabs(chrome.event.slug, "discounts", t)}>
        <div className="max-w-5xl space-y-6">
          <div className="max-w-2xl">
            <h2 className="text-lg font-semibold text-foreground">{t("Discount rules")}</h2>
            <p className="mt-1 text-sm text-foreground-muted">
              {t(
                "Syncing the discounts page with the agenda gives every program creator the discount from the first rule they match.",
              )}
            </p>
          </div>
          {rules.length > 0 ? (
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="min-w-full divide-y divide-border">
                <thead className="bg-bg-secondary">
                  <tr>
                    <th scope="col" className={th}>
                      {t("Order")}
                    </th>
                    <th scope="col" className={th}>
                      {t("Condition")}
                    </th>
                    <th scope="col" className={th}>
                      {t("Discount")}
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      <span className="sr-only">{t("Actions")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border bg-bg-primary">
                  {rules.map((rule) => (
                    <tr key={rule.id} className="hover:bg-bg-tertiary">
                      <td className="px-4 py-4 text-sm text-foreground-muted tabular-nums whitespace-nowrap">
                        {rule.order}
                      </td>
                      <td className="px-4 py-4 text-sm text-foreground">{rule.condition}</td>
                      <td className="px-4 py-4 text-sm text-foreground tabular-nums whitespace-nowrap">
                        {`${rule.percent}%`}
                      </td>
                      <td className="px-4 py-4">
                        <div className="flex items-center justify-end gap-2 whitespace-nowrap">
                          <a
                            href={`${base}/${rule.id}/edit/`}
                            className="btn btn-secondary px-3 py-1.5 text-xs gap-1.5 rounded-xl"
                          >
                            <span className="btn-label">{t("Edit rule")}</span>
                          </a>
                          <button
                            type="button"
                            className="btn btn-danger px-3 py-1.5 text-xs gap-1.5 rounded-xl"
                            onClick={() => setDeleting(rule.id)}
                          >
                            <span className="btn-label">{t("Delete rule")}</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="card">
              <div className="card-body max-w-2xl">
                <h2 className="text-lg font-semibold text-foreground">
                  {t("No discount rules yet")}
                </h2>
                <p className="mt-2 text-sm text-foreground-muted">
                  {t("Add a rule to have the agenda sync assign discounts on its own.")}
                </p>
                <div className="mt-5">
                  <AddLink href={`${base}/create/`} label={t("Add rule")} />
                </div>
              </div>
            </div>
          )}
        </div>
      </TabShell>
      <ConfirmDialog
        open={deleting !== null}
        message={t(
          "Delete this discount rule? Creators keep the discount they already have until the next sync.",
        )}
        labels={{
          title: t("Please confirm"),
          cancel: t("Cancel"),
          confirm: t("Delete rule"),
        }}
        onClose={() => setDeleting(null)}
        onConfirm={() => {
          if (deleting !== null) {
            router.post(`${base}/${deleting}/do/delete`, {}, { onFinish: () => setDeleting(null) });
          }
        }}
      />
    </PanelLayout>
  );
}
