import { router, usePage } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { Named } from "../../generated/Named";
import type { TrackForm as Track } from "../../generated/TrackForm";
import type { ShellProps } from "../../layouts/Shell";

import { CsrfField } from "../../components/CsrfField";
import { checkOutline, plusOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout } from "../../layouts/Panel";
import { Button } from "../../tessera/Button";
import { Checkbox } from "../../tessera/Checkbox";
import { FieldError, FieldScope } from "../../tessera/Field";
import { Input } from "../../tessera/Input";
import { Label, Legend } from "../../tessera/Label";

const box = "w-4 h-4 rounded border-border text-primary focus:ring-primary";

function Choices({
  title,
  name,
  options,
  chosen,
}: {
  title: string;
  name: string;
  options: Named[];
  chosen: number[];
}) {
  if (options.length === 0) return null;
  return (
    <fieldset>
      <Legend look="legacy">{title}</Legend>
      <div className="border border-border rounded-lg p-3 max-h-48 overflow-y-auto">
        {options.map((option) => (
          <label key={option.id} className="flex items-center gap-2 py-1 cursor-pointer">
            <Checkbox
              bare
              name={name}
              value={option.id}
              defaultChecked={chosen.includes(option.id)}
              className={box}
            />
            <span className="text-sm text-foreground">{option.name}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Django's `panel/track-create.html` and `track-edit.html`: one track's name, visibility,
 * spaces and managers. */
export default function TrackForm({
  shell,
  chrome,
  track,
}: {
  shell: ShellProps;
  chrome: Chrome;
  track: Track;
}) {
  const { t, tc } = translator(shell.locale);
  const errors = (usePage().props.errors ?? {}) as Record<string, string | undefined>;
  const [busy, setBusy] = useState(false);
  const confirming = errors.hiding_sessions !== undefined;
  const base = `/panel/event/${chrome.event.slug}/tracks`;
  const editing = track.slug !== null;
  const action = editing ? `${base}/${track.slug}/edit/` : `${base}/create/`;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    router.post(
      action,
      {
        name: String(data.get("name") ?? ""),
        is_public: data.get("is_public") === null ? "" : "on",
        space_pks: data.getAll("space_pks").map(String),
        manager_pks: data.getAll("manager_pks").map(String),
        confirmed_hiding: confirming ? "1" : "",
      },
      {
        preserveState: true,
        onStart: () => setBusy(true),
        onFinish: () => setBusy(false),
      },
    );
  };
  const actions = (
    <div className="flex items-center gap-3">
      <Button href={`${base}/`} variant="secondary">
        {t("Cancel")}
      </Button>
      <Button form="track-form" icon={editing ? checkOutline : plusOutline} disabled={busy}>
        {confirming ? t("Save anyway") : editing ? t("Save Changes") : t("Create Track")}
      </Button>
    </div>
  );
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="tracks"
      title={editing ? t("Edit Track") : t("New Track")}
      subtitle={
        editing
          ? `${chrome.event.name} · ${t("Tracks")} · ${track.name}`
          : `${chrome.event.name} · ${t("Tracks")}`
      }
      actions={actions}
    >
      <div className="panel-bleed">
        <form id="track-form" method="post" onSubmit={submit} className="max-w-2xl">
          <CsrfField />
          <div className="card">
            <div className="card-body">
              <h3 className="text-lg font-semibold text-foreground mb-6">{t("Track Details")}</h3>
              {errors.__all__ !== undefined && (
                <div
                  role="alert"
                  className="mb-4 rounded-lg bg-danger-bg p-3 text-sm text-danger-text"
                >
                  {errors.__all__}
                </div>
              )}
              <div className="space-y-6">
                <FieldScope name="name" error={errors.name}>
                  <div>
                    <Label look="legacy">{tc("place", "Name")}</Label>
                    <Input
                      look="legacy"
                      defaultValue={track.name}
                      placeholder={t("e.g., RPG, Board Games, LARP")}
                    />
                    <FieldError look="legacy" />
                  </div>
                </FieldScope>
                <div>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <Checkbox
                      bare
                      name="is_public"
                      id="id_is_public"
                      defaultChecked={track.isPublic}
                      className={box}
                    />
                    <span className="text-sm font-medium text-foreground">{t("Public track")}</span>
                  </label>
                  <p className="mt-1 text-xs text-foreground-muted">
                    {t(
                      "Public tracks are shown to proposers in the submission wizard, and their sessions appear on the event schedule.",
                    )}
                  </p>
                  {confirming && (
                    <div className="mt-3 text-sm" role="alert">
                      <p className="font-medium">{errors.hiding_sessions}</p>
                      <p className="text-foreground-muted mt-1">{errors.hiding_sign_ups}</p>
                    </div>
                  )}
                </div>
                <Choices
                  title={t("Spaces")}
                  name="space_pks"
                  options={track.spaces}
                  chosen={track.spaceIds}
                />
                <Choices
                  title={t("Managers")}
                  name="manager_pks"
                  options={track.managers}
                  chosen={track.managerIds}
                />
              </div>
            </div>
          </div>
        </form>
      </div>
    </PanelLayout>
  );
}
