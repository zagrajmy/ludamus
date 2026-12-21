import { router, usePage } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { CheckAnswer } from "../../generated/CheckAnswer";
import type { EventIntegration } from "../../generated/EventIntegration";
import type { IntegrationFormOptions } from "../../generated/IntegrationFormOptions";
import type { ShellProps } from "../../layouts/Shell";

import { playOutline, plusOutline } from "../../components/icons";
import { csrfToken } from "../../csrf";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout } from "../../layouts/Panel";
import { Button } from "../../tessera/Button";
import { FormErrors } from "../../tessera/Field";
import { Input } from "../../tessera/Input";
import { Label } from "../../tessera/Label";
import { Select } from "../../tessera/Select";
import { Textarea } from "../../tessera/Textarea";

const label = "block text-sm font-medium text-foreground";

function FieldErrors({ id, error }: { id: string; error: string | undefined }) {
  if (error === undefined) return null;
  return (
    <div id={id} role="alert" aria-live="polite">
      {error.split("\n").map((line) => (
        <p key={line} className="mt-1 text-xs text-danger">
          {line}
        </p>
      ))}
    </div>
  );
}

/** Django's `event/panel/integrations/create.html` and `edit.html` with `_form.html`: the
 * implementation is fixed once made, and "Check integration" runs the implementation's check
 * against the picked connection and config, handing back the signature a save needs. */
export default function IntegrationForm({
  shell,
  chrome,
  integration,
  options,
}: {
  shell: ShellProps;
  chrome: Chrome;
  integration: EventIntegration | null;
  options: IntegrationFormOptions;
}) {
  const { t } = translator(shell.locale);
  const errors = (usePage().props.errors ?? {}) as Record<string, string | undefined>;
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<CheckAnswer | null>(null);
  const [signature, setSignature] = useState("");
  const creating = integration === null;
  const base = `/panel/event/${chrome.event.slug}/settings/integrations`;
  const action = creating ? `${base}/add/` : `${base}/${integration.id}/edit/`;
  const values = (form: HTMLFormElement) => {
    const data = new FormData(form);
    return {
      display_name: String(data.get("display_name") ?? ""),
      implementation: creating
        ? String(data.get("implementation") ?? "")
        : integration.implementation,
      connection: String(data.get("connection") ?? ""),
      config_json: String(data.get("config_json") ?? ""),
    };
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    router.post(
      action,
      { ...values(event.currentTarget), last_ok_signature: signature },
      { preserveState: true, onStart: () => setBusy(true), onFinish: () => setBusy(false) },
    );
  };
  const check = async (form: HTMLFormElement | null) => {
    if (form === null) return;
    setChecking(true);
    try {
      const body = new URLSearchParams(values(form));
      const response = await fetch(`${base}/check/`, {
        method: "POST",
        credentials: "same-origin",
        headers: { Accept: "application/json", "X-CSRF-TOKEN": csrfToken() },
        body,
      });
      const answer = response.ok
        ? ((await response.json()) as CheckAnswer)
        : { passed: false, hint: "", signature: "" };
      setResult(answer);
      setSignature(answer.signature);
    } catch {
      setResult({ passed: false, hint: "", signature: "" });
      setSignature("");
    } finally {
      setChecking(false);
    }
  };
  const header = (
    <div className="flex items-center gap-3">
      {/* NOTE: `edit.html` draws plain `btn` links, a size up from `create.html`'s
          `tessera_button`s. */}
      <Button href={`${base}/`} visit variant="secondary" size={creating ? undefined : "btn"}>
        {t("Cancel")}
      </Button>
      <Button
        form="integration-form"
        icon={creating ? plusOutline : undefined}
        size={creating ? undefined : "btn"}
        disabled={busy}
      >
        {creating ? t("Create") : t("Save")}
      </Button>
    </div>
  );
  const select = (
    name: string,
    text: string,
    choices: { value: string; label: string }[],
    selected: string,
    disabled = false,
  ) => (
    <div className="space-y-1">
      <Label bare className={label} htmlFor={`id_${name}`}>
        {text}
      </Label>
      <Select
        id={`id_${name}`}
        name={name}
        required
        disabled={disabled}
        defaultValue={selected}
        aria-invalid={errors[name] !== undefined}
        aria-describedby={disabled ? `id_${name}_help id_${name}_errors` : `id_${name}_errors`}
      >
        {!disabled && <option value="">---------</option>}
        {choices.map((choice) => (
          <option key={choice.value} value={choice.value}>
            {choice.label}
          </option>
        ))}
      </Select>
      {disabled && (
        <p id={`id_${name}_help`} className="mt-1 text-xs text-foreground-muted">
          {t("Implementation cannot change after creation.")}
        </p>
      )}
      <FieldErrors id={`id_${name}_errors`} error={errors[name]} />
    </div>
  );
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="settings"
      title={creating ? t("New integration") : t("Edit integration")}
      subtitle={creating ? chrome.event.name : `${chrome.event.name} · ${integration.displayName}`}
      actions={header}
    >
      <form id="integration-form" onSubmit={submit} className="max-w-3xl p-3 sm:p-4" noValidate>
        <div className="card">
          <div className="card-body space-y-4">
            <FormErrors errors={[errors.__all__]} />
            <div className="space-y-1">
              <Label bare className={label} htmlFor="id_display_name">
                {t("Display name")}
              </Label>
              <Input
                id="id_display_name"
                name="display_name"
                required
                maxLength={255}
                defaultValue={integration?.displayName ?? ""}
                aria-invalid={errors.display_name !== undefined}
                aria-describedby="id_display_name_errors"
              />
              <FieldErrors id="id_display_name_errors" error={errors.display_name} />
            </div>
            {select(
              "implementation",
              t("Implementation"),
              options.implementations,
              integration?.implementation ?? "",
              !creating,
            )}
            {select(
              "connection",
              t("Connection"),
              options.connections,
              integration === null ? "" : String(integration.connectionId),
            )}
            <div className="space-y-1">
              <Label bare className={label} htmlFor="id_config_json">
                {t("Configuration (JSON)")}
              </Label>
              <Textarea
                id="id_config_json"
                name="config_json"
                rows={12}
                monospace
                required
                spellCheck={false}
                defaultValue={integration?.configJson ?? "{}"}
                aria-invalid={errors.config_json !== undefined}
                aria-describedby="id_config_json_help id_config_json_errors"
              />
              <p id="id_config_json_help" className="mt-1 text-xs text-foreground-muted">
                {t(
                  "A JSON object configuring the selected implementation. Run a successful check before saving.",
                )}
              </p>
              <FieldErrors id="id_config_json_errors" error={errors.config_json} />
            </div>
            <div className="flex items-center justify-between gap-3 pt-4 border-t border-border sticky bottom-0 bg-bg-secondary py-3">
              <Button
                type="button"
                variant="secondary"
                size="btn"
                icon={playOutline}
                className="flex gap-4"
                disabled={checking}
                onClick={(event) => void check(event.currentTarget.closest("form"))}
              >
                {t("Check integration")}
                {/* NOTE: Django's `htmx-indicator` keeps its room while hidden, so the button is as wide
                    idle as while checking. */}
                <span className={`ml-4 ${checking ? "" : "opacity-0"}`} aria-hidden={!checking}>
                  {t("Checking…")}
                </span>
              </Button>
              <div className="text-sm flex-1 mx-4" aria-live="polite">
                {result !== null &&
                  (result.passed ? (
                    <span className="text-success font-medium">{t("Check passed.")}</span>
                  ) : (
                    <span className="text-danger font-medium">
                      {result.hint === "" ? t("Check failed.") : result.hint}
                    </span>
                  ))}
              </div>
            </div>
          </div>
        </div>
      </form>
    </PanelLayout>
  );
}
