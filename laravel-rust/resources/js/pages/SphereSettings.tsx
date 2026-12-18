import { router, usePage } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { SphereChatSettings } from "../generated/SphereChatSettings";
import type { SphereSettings as Settings } from "../generated/SphereSettings";
import type { ShellProps } from "../layouts/Shell";

import { Dropzone, type Picked } from "../components/Dropzone";
import { Icon } from "../components/Icon";
import { checkOutline } from "../components/icons";
import { translator } from "../i18n";
import { PanelLayout, type SphereChrome, TabShell, sphereTabs } from "../layouts/Panel";

type Props = {
  shell: ShellProps;
  chrome: SphereChrome;
  settings: Settings;
  chat: SphereChatSettings;
  logoUrl: string | null;
  policies: { value: string; label: string }[];
  logoAccept: string;
};

type T = (msgid: string) => string;

function Toggle({
  name,
  label,
  help,
  checked,
}: {
  name: string;
  label: string;
  help: string;
  checked: boolean;
}) {
  return (
    <div className="flex items-start gap-3">
      <input
        id={`id_${name}`}
        name={name}
        type="checkbox"
        defaultChecked={checked}
        aria-describedby={`id_${name}_help`}
        className="mt-1 size-4 rounded border-border"
      />
      <div>
        <label htmlFor={`id_${name}`} className="text-sm font-medium text-foreground-secondary">
          {label}
        </label>
        <p id={`id_${name}_help`} className="text-xs text-foreground-muted">
          {help}
        </p>
      </div>
    </div>
  );
}

function Heading({ children }: { children: string }) {
  return <h2 className="text-sm font-semibold text-foreground mt-8">{children}</h2>;
}

function Toggles({ settings, chat, t }: { settings: Settings; chat: SphereChatSettings; t: T }) {
  return (
    <>
      <Toggle
        name="allow_facilitator_session_edit"
        label={t("Allow facilitators to edit their own sessions")}
        help={t("Default for the whole sphere. Events can override this setting.")}
        checked={settings.allowFacilitatorSessionEdit}
      />
      <Heading>{t("Chat")}</Heading>
      <div className="mt-4">
        <Toggle
          name="parley_enabled"
          label={t("Enable chat")}
          help={t(
            "Signed-in people can talk in the rooms of the programme points they take part in. Turning it off closes every chat of the sphere.",
          )}
          checked={chat.parleyEnabled}
        />
      </div>
      <div className="mt-4">
        <Toggle
          name="parley_organizers_enabled"
          label={t("Organizers' room")}
          help={t("A room only the sphere's team can read and write in.")}
          checked={chat.parleyOrganizersEnabled}
        />
      </div>
      <div className="mt-4">
        <Toggle
          name="parley_events_enabled"
          label={t("Event chats")}
          help={t(
            "Default for the whole sphere: one chat per event for everyone with a place or on a waitlist, the hosts and the team. Events can override this setting.",
          )}
          checked={chat.parleyEventsEnabled}
        />
      </div>
      <Heading>{t("Scheduling")}</Heading>
      <div className="mt-4">
        <Toggle
          name="require_session_space"
          label={t("Require a space for every scheduled session")}
          help={t(
            "Default for the whole sphere; events can override it. Turn on for conventions that put every session in a room. Off, a session can be accepted before its room is known.",
          )}
          checked={settings.requireSessionSpace}
        />
      </div>
      <Heading>{t("Event covers")}</Heading>
      <div className="mt-4">
        <Toggle
          name="event_cover_buttons_at_bottom"
          label={t("Place event cover buttons at the bottom right")}
          help={t(
            "Shows print and venue map buttons in a horizontal row at the bottom right of event covers.",
          )}
          checked={settings.eventCoverButtonsAtBottom}
        />
      </div>
    </>
  );
}

/** Django's `sphere/panel/sphere-settings.html`. */
export default function SphereSettings({
  shell,
  chrome,
  settings,
  chat,
  logoUrl,
  policies,
  logoAccept,
}: Props) {
  const { t } = translator(shell.locale);
  const errors = (usePage().props.errors ?? {}) as Record<string, string | undefined>;
  const [logo, setLogo] = useState<Picked>({ file: null, clear: false });
  const [busy, setBusy] = useState(false);
  const confirming = errors.confirm_encounters !== undefined;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data: Record<string, string | File> = {};
    for (const [key, value] of new FormData(event.currentTarget)) {
      if (typeof value === "string") data[key] = value;
    }
    if (logo.file) data.logo = logo.file;
    else if (logo.clear) data["logo-clear"] = "on";
    if (confirming) data.confirmed_encounters_disable = "1";
    router.post("/multiverse/panel/", data, {
      forceFormData: true,
      preserveState: true,
      preserveScroll: true,
      onStart: () => setBusy(true),
      onFinish: () => setBusy(false),
    });
  };

  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="sphere-settings"
      title={t("Sphere settings")}
      subtitle={settings.name}
      actions={false}
    >
      <TabShell tabs={sphereTabs("general", t)} label={t("Sphere settings sections")}>
        <div>
          <div className="card overflow-hidden max-w-2xl">
            <dl className="divide-y divide-border">
              <div className="px-6 py-4 grid grid-cols-3 gap-4">
                <dt className="text-sm font-medium text-foreground-muted">{t("Name")}</dt>
                <dd className="text-sm text-foreground col-span-2">{settings.name}</dd>
              </div>
            </dl>
          </div>
          <form onSubmit={submit} className="card overflow-hidden max-w-2xl mt-6">
            <div className="card-body">
              <Toggles settings={settings} chat={chat} t={t} />
              <div className="mt-6">
                <p className="block text-sm font-medium text-foreground-secondary mb-1">
                  {t("Logo")}
                </p>
                <Dropzone
                  id="id_logo"
                  name="logo"
                  label={t("Logo")}
                  accept={logoAccept}
                  initialUrl={logoUrl ?? ""}
                  initialName={settings.logoOriginalName}
                  error={errors.logo}
                  contain
                  onPick={setLogo}
                  t={t}
                />
              </div>
              <Heading>{t("Encounters")}</Heading>
              <fieldset className="mt-4">
                <legend className="text-sm font-medium text-foreground-secondary mb-1">
                  {t("Who may organize encounters")}
                </legend>
                <div className="space-y-2">
                  {policies.map((policy) => (
                    <label key={policy.value} className="flex items-center gap-2 text-sm">
                      <input
                        type="radio"
                        name="encounters_policy"
                        value={policy.value}
                        defaultChecked={settings.encountersPolicy === policy.value}
                      />
                      {policy.label}
                    </label>
                  ))}
                </div>
                <p className="text-xs text-foreground-muted mt-1">
                  {t(
                    "Encounters are small meetups organized by hand. Public ones are listed for everyone on the events page.",
                  )}
                </p>
                {errors.encounters_policy && (
                  <p className="text-xs mt-1 text-danger">{errors.encounters_policy}</p>
                )}
              </fieldset>
              {confirming && (
                <div className="mt-6 text-sm" role="alert">
                  <p className="font-medium">{t("This sphere already has encounters.")}</p>
                  <p className="text-foreground-muted mt-1">{errors.confirm_encounters}</p>
                </div>
              )}
              <div className="mt-6">
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  <Icon icon={checkOutline} className="w-4 h-4 mr-2" />
                  {confirming ? t("Save anyway") : t("Save Settings")}
                </button>
              </div>
            </div>
          </form>
        </div>
      </TabShell>
    </PanelLayout>
  );
}
