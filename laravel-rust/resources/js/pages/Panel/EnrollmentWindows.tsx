import { router } from "@inertiajs/react";
import { useState } from "react";

import type { WindowListed } from "../../generated/WindowListed";
import type { WindowStatus } from "../../generated/WindowStatus";
import type { ShellProps } from "../../layouts/Shell";

import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Icon } from "../../components/Icon";
import { plusOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout, TabShell, settingsTabs } from "../../layouts/Panel";

const th = "px-4 py-3 text-left text-sm font-medium text-foreground-secondary";
const badge = "inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium";

function AddLink({ href, label }: { href: string; label: string }) {
  return (
    <a href={href} className="btn btn-primary">
      <Icon icon={plusOutline} className="w-4 h-4" />
      <span className="btn-label">{label}</span>
    </a>
  );
}

/** Django's `panel/enrollment-settings.html`: the event's enrollment windows. */
export default function EnrollmentWindows({
  shell,
  chrome,
  windows,
}: {
  shell: ShellProps;
  chrome: Chrome;
  windows: WindowListed[];
}) {
  const { t } = translator(shell.locale);
  const base = `/panel/event/${chrome.event.slug}/settings/enrollment`;
  const [deleting, setDeleting] = useState<number | null>(null);
  const status = (value: WindowStatus) => {
    if (value === "ended") {
      return <span className={`${badge} bg-bg-tertiary text-foreground-muted`}>{t("Ended")}</span>;
    }
    if (value === "upcoming") {
      return <span className={`${badge} bg-info-bg text-info-text`}>{t("Upcoming")}</span>;
    }
    return <span className={`${badge} bg-success-bg text-success-text`}>{t("Active")}</span>;
  };
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="settings"
      title={t("Event Settings")}
      subtitle={chrome.event.name}
      actions={
        windows.length > 0 && (
          <AddLink href={`${base}/create/`} label={t("Add enrollment window")} />
        )
      }
    >
      <TabShell tabs={settingsTabs(chrome.event.slug, "enrollment", t)}>
        <div className="max-w-5xl space-y-6">
          <div className="max-w-2xl">
            <h2 className="text-lg font-semibold text-foreground">{t("Enrollment windows")}</h2>
            <p className="mt-1 text-sm text-foreground-muted">
              {t("Set when enrollment opens and which rules apply.")}
            </p>
          </div>
          {windows.length > 0 ? (
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="min-w-full divide-y divide-border">
                <thead className="bg-bg-secondary">
                  <tr>
                    <th scope="col" className={th}>
                      {t("Period")}
                    </th>
                    <th scope="col" className={th}>
                      {t("Seats")}
                    </th>
                    <th scope="col" className={th}>
                      {t("Access")}
                    </th>
                    <th scope="col" className={th}>
                      {t("Status")}
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      <span className="sr-only">{t("Actions")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border bg-bg-primary">
                  {windows.map((window) => (
                    <tr key={window.id}>
                      <td className="px-4 py-4 text-sm text-foreground whitespace-nowrap">
                        <div>{window.opens}</div>
                        <div className="text-foreground-muted">{window.closes}</div>
                      </td>
                      <td className="px-4 py-4 text-sm text-foreground tabular-nums whitespace-nowrap">
                        {t("%(percentage)s%% of capacity", { percentage: window.percentage })}
                      </td>
                      <td className="px-4 py-4 text-sm text-foreground-secondary">
                        {window.restricted
                          ? t("Configured people only")
                          : t("Everyone with an account")}
                        {window.anonymous && (
                          <div className="text-foreground-muted">
                            {t("Anonymous enrollment allowed")}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-4 text-sm whitespace-nowrap">
                        {status(window.status)}
                      </td>
                      <td className="px-4 py-4">
                        <div className="flex items-center justify-end gap-2 whitespace-nowrap">
                          <a
                            href={`${base}/${window.id}/edit/`}
                            className="btn btn-secondary px-3 py-1.5 text-xs gap-1.5 rounded-xl"
                          >
                            <span className="btn-label">{t("Edit window")}</span>
                          </a>
                          <button
                            type="button"
                            className="btn btn-danger px-3 py-1.5 text-xs gap-1.5 rounded-xl"
                            onClick={() => setDeleting(window.id)}
                          >
                            <span className="btn-label">{t("Delete window")}</span>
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
                  {t("Enrollment is closed")}
                </h2>
                <p className="mt-2 text-sm text-foreground-muted">
                  {t("Add an enrollment window to let participants join scheduled program items.")}
                </p>
                <div className="mt-5">
                  <AddLink href={`${base}/create/`} label={t("Add enrollment window")} />
                </div>
              </div>
            </div>
          )}
        </div>
      </TabShell>
      <ConfirmDialog
        open={deleting !== null}
        message={t(
          "Delete this enrollment window? Its user and domain access rules will also be deleted.",
        )}
        labels={{ title: t("Please confirm"), cancel: t("Cancel"), confirm: t("Delete window") }}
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
