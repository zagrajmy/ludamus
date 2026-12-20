import { Link } from "@inertiajs/react";

import type { EventIntegration } from "../../generated/EventIntegration";
import type { ShellProps } from "../../layouts/Shell";

import { CsrfField } from "../../components/CsrfField";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout } from "../../layouts/Panel";
import { Button } from "../../tessera/Button";

/** Django's `event/panel/integrations/delete.html`: a native form. */
export default function IntegrationDelete({
  shell,
  chrome,
  integration,
}: {
  shell: ShellProps;
  chrome: Chrome;
  integration: EventIntegration;
}) {
  const { t } = translator(shell.locale);
  const base = `/panel/event/${chrome.event.slug}/settings/integrations`;
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="settings"
      title={t("Delete integration")}
      subtitle={`${chrome.event.name} · ${integration.displayName}`}
    >
      <form
        method="post"
        className="max-w-xl p-3 sm:p-4"
        action={`${base}/${integration.id}/delete/`}
      >
        <CsrfField />
        <div className="card card-body">
          <p className="text-foreground-secondary mb-2">
            {t('Are you sure you want to delete integration "%(name)s"?', {
              name: integration.displayName,
            })}
          </p>
          <ul className="text-sm text-foreground-muted mb-4 space-y-1">
            <li>
              {t("Implementation:")} <code>{integration.implementation}</code>
            </li>
            <li>
              {t("Connection:")} {integration.connectionDisplayName}
            </li>
          </ul>
          <div className="flex justify-end gap-2">
            <Link href={`${base}/`} className="btn btn-secondary">
              {t("Cancel")}
            </Link>
            <Button variant="danger" size="btn">
              {t("Delete")}
            </Button>
          </div>
        </div>
      </form>
    </PanelLayout>
  );
}
