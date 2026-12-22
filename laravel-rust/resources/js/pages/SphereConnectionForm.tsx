import { router, usePage } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { PanelConnection as Connection } from "../generated/PanelConnection";

import { Icon } from "../components/Icon";
import { checkCircleOutline, exclamationTriangleOutline } from "../components/icons";
import { translator } from "../i18n";
import { PanelLayout, type SphereChrome } from "../layouts/Panel";
import { type ShellProps } from "../layouts/Shell";
import { Button } from "../tessera/Button";
import { Checkbox } from "../tessera/Checkbox";
import { FormErrors } from "../tessera/Field";
import { Input } from "../tessera/Input";
import { Label } from "../tessera/Label";
import { Textarea } from "../tessera/Textarea";

const BASE = "/multiverse/panel/connections";
const LABEL = "block text-sm font-medium text-foreground";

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
      <Label bare className={LABEL} htmlFor="id_secret">
        {t("Secret")}
      </Label>
      <Textarea
        id="id_secret"
        name="secret"
        rows={8}
        monospace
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
        <div className="card card-body max-w-xl">
          <form onSubmit={submit} className="space-y-4" noValidate>
            <FormErrors errors={[errors.__all__]} />
            <div className="space-y-1">
              <Label bare className={LABEL} htmlFor="id_display_name">
                {t("Display name")}
              </Label>
              <Input
                id="id_display_name"
                name="display_name"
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
                      <span className="text-foreground-muted">
                        {t("No secret configured yet.")}
                      </span>
                    </>
                  )}
                </p>
                {/* NOTE: Django wraps the box in a block, whose line box is 4px taller than the label. */}
                <div>
                  <Checkbox
                    id="id_replace_secret"
                    name="replace_secret"
                    label={t("Replace secret")}
                    checked={replace}
                    onChange={(event) => setReplace(event.currentTarget.checked)}
                    aria-controls="secret-section"
                    aria-expanded={replace}
                  />
                </div>
                <div id="secret-section" hidden={!replace} className="space-y-1">
                  {secretField}
                </div>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-4 border-t border-border">
              <Button href={`${BASE}/`} visit variant="secondary" size="btn">
                {t("Cancel")}
              </Button>
              <Button size="btn" disabled={busy}>
                {creating ? t("Create") : t("Save")}
              </Button>
            </div>
          </form>
        </div>
      </div>
    </PanelLayout>
  );
}
