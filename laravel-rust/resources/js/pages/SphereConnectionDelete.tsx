import { Link } from "@inertiajs/react";

import type { PanelConnection as Connection } from "../generated/PanelConnection";

import { CsrfField } from "../components/CsrfField";
import { translator } from "../i18n";
import { Shell, type ShellProps } from "../layouts/Shell";

const BASE = "/multiverse/panel/connections";

/** Django's `sphere/panel/connections/delete.html`: a native form, so the delete is sent
 * whatever the browser does next. */
export default function SphereConnectionDelete({
  shell,
  connection,
}: {
  shell: ShellProps;
  connection: Connection;
}) {
  const { t } = translator(shell.locale);
  return (
    <Shell shell={shell}>
      <header className="mb-6">
        <h1 className="text-xl font-bold text-foreground">{t("Delete connection")}</h1>
        <p className="mt-1 text-foreground-muted text-sm">{connection.displayName}</p>
      </header>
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
            <button type="submit" className="btn btn-danger">
              {t("Delete")}
            </button>
          </div>
        </form>
      </div>
    </Shell>
  );
}
