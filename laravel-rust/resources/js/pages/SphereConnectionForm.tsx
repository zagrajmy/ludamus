import { Link, router, usePage } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { PanelConnection as Connection } from "../generated/PanelConnection";

import { Icon } from "../components/Icon";
import { checkCircleOutline, exclamationTriangleOutline } from "../components/icons";
import { translator } from "../i18n";
import { PanelLayout, type SphereChrome } from "../layouts/Panel";
import { type ShellProps } from "../layouts/Shell";

const BASE = "/multiverse/panel/connections";
const field = "w-full rounded-lg border border-border bg-bg-secondary px-3 py-2 text-sm";

function FieldErrors({ id, error }: { id: string; error: string | undefined }) {
  if (error === undefined) return null;
  return (
    <div id={id} role="alert" aria-live="polite">
      <p className="mt-1 text-xs text-danger">{error}</p>
    </div>
  );
}

/** Django's `sphere/panel/connections/create.html` and `edit.html`. The secret is never sent
 * back: on a failed save it is pasted again. */
export default function SphereConnectionForm({
  shell,
  chrome,
  connection,
}: {
  shell: ShellProps;
  chrome: SphereChrome;
  connection: Connection | null;
}) {
  const { t } = translator(shell.locale);
  const errors = (usePage().props.errors ?? {}) as Record<string, string | undefined>;
  const [busy, setBusy] = useState(false);
  const [replace, setReplace] = useState(false);
  const creating = connection === null;
  const action = creating ? `${BASE}/create/` : `${BASE}/${connection.id}/edit/`;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    router.post(
      action,
      {
        display_name: String(data.get("display_name") ?? ""),
        secret: String(data.get("secret") ?? ""),
        replace_secret: data.get("replace_secret") === null ? "" : "on",
      },
      { preserveState: true, onStart: () => setBusy(true), onFinish: () => setBusy(false) },
    );
  };
  const secretField = (
    <>
      <label className="block text-sm font-medium text-foreground" htmlFor="id_secret">
        {t("Secret")}
      </label>
      <textarea
        id="id_secret"
        name="secret"
        rows={8}
        className={`${field} font-mono`}
        required={creating || replace}
        autoComplete="off"
        spellCheck={false}
        autoCapitalize="off"
        aria-invalid={errors.secret !== undefined}
        aria-describedby="id_secret_help id_secret_errors"
      />
      <p id="id_secret_help" className="mt-1 text-xs text-foreground-muted">
        {t("Paste the API connection secret.")}
      </p>
      <FieldErrors id="id_secret_errors" error={errors.secret} />
    </>
  );
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="sphere-settings"
      title={creating ? t("New connection") : t("Edit connection")}
      subtitle={creating ? shell.sphereName : connection.displayName}
      actions={false}
    >
      <div className="panel-bleed">
        <form onSubmit={submit} className="card card-body max-w-xl space-y-4" noValidate>
          <div className="space-y-1">
            <label className="block text-sm font-medium text-foreground" htmlFor="id_display_name">
              {t("Display name")}
            </label>
            <input
              id="id_display_name"
              name="display_name"
              className={field}
              required
              maxLength={255}
              defaultValue={connection?.displayName ?? ""}
              aria-invalid={errors.display_name !== undefined}
              aria-describedby="id_display_name_errors"
            />
            <FieldErrors id="id_display_name_errors" error={errors.display_name} />
          </div>
          {creating ? (
            <div className="space-y-1 pt-2 border-t border-border">{secretField}</div>
          ) : (
            <div className="space-y-2 pt-2 border-t border-border">
              <p className="flex items-center gap-2 text-sm">
                {connection.hasSecret ? (
                  <>
                    <Icon
                      icon={checkCircleOutline}
                      className="w-4 h-4 flex-shrink-0 text-success"
                    />
                    <span className="text-foreground-secondary">{t("Secret configured")}</span>
                  </>
                ) : (
                  <>
                    <Icon
                      icon={exclamationTriangleOutline}
                      className="w-4 h-4 flex-shrink-0 text-foreground-muted"
                    />
                    <span className="text-foreground-muted">{t("No secret configured yet.")}</span>
                  </>
                )}
              </p>
              <div className="flex items-center gap-2">
                <input
                  id="id_replace_secret"
                  type="checkbox"
                  name="replace_secret"
                  checked={replace}
                  onChange={(event) => setReplace(event.currentTarget.checked)}
                  aria-controls="secret-section"
                  aria-expanded={replace}
                />
                <label htmlFor="id_replace_secret" className="text-sm font-medium text-foreground">
                  {t("Replace secret")}
                </label>
              </div>
              <div id="secret-section" hidden={!replace} className="space-y-1">
                {secretField}
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-4 border-t border-border">
            <Link href={`${BASE}/`} className="btn btn-secondary">
              {t("Cancel")}
            </Link>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {creating ? t("Create") : t("Save")}
            </button>
          </div>
        </form>
      </div>
    </PanelLayout>
  );
}
