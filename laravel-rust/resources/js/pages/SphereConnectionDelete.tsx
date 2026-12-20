import { Link } from "@inertiajs/react";

import type { PanelConnection as Connection } from "../generated/PanelConnection";

import { CsrfField } from "../components/CsrfField";
import { translator } from "../i18n";
import { PanelLayout, type SphereChrome } from "../layouts/Panel";
import { type ShellProps } from "../layouts/Shell";
import { Button } from "../tessera/Button";

const BASE = "/multiverse/panel/connections";

/** Django's `sphere/panel/connections/delete.html`: a native form, so the delete is sent
 * whatever the browser does next. */
export default function SphereConnectionDelete({
  shell,
  chrome,
  connection,
}: {
  shell: ShellProps;
  chrome: SphereChrome;
  connection: Connection;
}) {
  const { t } = translator(shell.locale);
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="sphere-settings"
      title={t("Delete connection")}
      subtitle={connection.displayName}
      actions={false}
    >
      <div className="panel-bleed">
        <div className="card card-body max-w-xl">
          <p className="text-foreground-secondary mb-4">
            {t('Are you sure you want to delete connection "%(name)s"?', {
              name: connection.displayName,
            })}
          </p>
          <form method="post" action={`${BASE}/${connection.id}/do/delete/`}>
            <CsrfField />
            <div className="flex justify-end gap-2">
              <Link href={`${BASE}/`} className="btn btn-secondary">
                {t("Cancel")}
              </Link>
              <Button variant="danger" size="btn">
                {t("Delete")}
              </Button>
            </div>
          </form>
        </div>
      </div>
    </PanelLayout>
  );
}
