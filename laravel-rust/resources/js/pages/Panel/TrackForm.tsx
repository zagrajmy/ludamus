import { router, usePage } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { Named } from "../../generated/Named";
import type { TrackForm as Track } from "../../generated/TrackForm";
import type { ShellProps } from "../../layouts/Shell";

import { CsrfField } from "../../components/CsrfField";
import { Icon } from "../../components/Icon";
import { checkOutline, plusOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout } from "../../layouts/Panel";

const label = "block text-sm font-medium text-foreground-secondary mb-1";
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
      <legend className={label}>{title}</legend>
      <div className="border border-border rounded-lg p-3 max-h-48 overflow-y-auto">
        {options.map((option) => (
          <label key={option.id} className="flex items-center gap-2 py-1 cursor-pointer">
            <input
              type="checkbox"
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
      <a href={`${base}/`} className="btn btn-secondary px-4 py-2 text-sm">
        <span className="btn-label">{t("Cancel")}</span>
      </a>
      <button
        type="submit"
        form="track-form"
        className="btn btn-primary px-4 py-2 text-sm"
        disabled={busy}
      >
        <Icon icon={editing ? checkOutline : plusOutline} className="w-4 h-4" />
        <span className="btn-label">{editing ? t("Save Changes") : t("Create Track")}</span>
      </button>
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
                <div>
                  <label className={label} htmlFor="id_name">
                    {tc("place", "Name")}
                  </label>
                  <input
                    type="text"
                    name="name"
                    id="id_name"
                    defaultValue={track.name}
                    className={`w-full border ${errors.name === undefined ? "border-border" : "border-danger"} rounded-lg px-4 py-2 focus:outline-none focus:ring-2 focus:ring-primary`}
                    placeholder={t("e.g., RPG, Board Games, LARP")}
                    aria-invalid={errors.name !== undefined}
                    aria-describedby={errors.name === undefined ? undefined : "id_name_error"}
                  />
                  {errors.name !== undefined && (
                    <p id="id_name_error" className="mt-1 text-sm text-danger">
                      {errors.name}
                    </p>
                  )}
                </div>
                <div>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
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
