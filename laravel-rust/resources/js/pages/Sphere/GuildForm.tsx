import { router, usePage } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { GuildDetail } from "../../generated/GuildDetail";
import type { RosterRow } from "../../generated/RosterRow";
import type { ShellProps } from "../../layouts/Shell";

import { Avatar } from "../../components/Avatar";
import { checkOutline, plusOutline, xMarkOutline } from "../../components/icons";
import { type Translate, translator } from "../../i18n";
import { PanelLayout, type SphereChrome } from "../../layouts/Panel";
import { Button, IconButton } from "../../tessera/Button";
import { Field, FormErrors } from "../../tessera/Field";
import { FileField, type Picked } from "../../tessera/FileInput";
import { Input } from "../../tessera/Input";

type T = Translate["t"];

const BASE = "/multiverse/panel/guilds";

function DetailsForm({
  guild,
  logoAccept,
  t,
}: {
  guild: GuildDetail | null;
  logoAccept: string;
  t: T;
}) {
  const errors = (usePage().props.errors ?? {}) as Record<string, string | undefined>;
  const [logo, setLogo] = useState<Picked>({ file: null, clear: false });
  const [busy, setBusy] = useState(false);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data: Record<string, string | File> = {};
    for (const [key, value] of new FormData(event.currentTarget)) {
      if (typeof value === "string") data[key] = value;
    }
    if (logo.file) data.logo = logo.file;
    else if (logo.clear) data["logo-clear"] = "on";
    router.post(guild ? `${BASE}/${guild.id}/edit/` : `${BASE}/create/`, data, {
      forceFormData: true,
      preserveState: true,
      preserveScroll: true,
      onStart: () => setBusy(true),
      onFinish: () => setBusy(false),
    });
  };
  return (
    <form onSubmit={submit} className={guild ? "card p-6" : "card p-6 max-w-2xl"}>
      {guild && (
        <h2 className="text-lg font-semibold text-foreground mb-4">{t("Guild details")}</h2>
      )}
      <FormErrors errors={[errors.__all__]} />
      <div className="space-y-6">
        <Field name="name" label={t("Guild name")} error={errors.name || undefined} required>
          <Input maxLength={255} defaultValue={guild?.name ?? ""} />
        </Field>
        <FileField
          id="id_logo"
          name="logo"
          label={t("Logo")}
          accept={logoAccept}
          initialUrl={guild?.logo ? `/media/${guild.logo}` : ""}
          initialName={guild?.logoOriginalName ?? ""}
          help={t(
            "The mark shown beside members' names on programme cards. Square, one colour, no lettering — it renders as small as 14 px. Max 8 MB. SVG, PNG, WebP, JPG, or AVIF.",
          )}
          error={errors.logo}
          contain
          onPick={setLogo}
        />
      </div>
      <div className={guild ? "mt-6" : "mt-6 flex items-center gap-3"}>
        <Button icon={guild ? checkOutline : plusOutline} fullWidthMobile={false} disabled={busy}>
          {guild ? t("Save") : t("Create guild")}
        </Button>
        {!guild && (
          <Button href={`${BASE}/`} visit variant="secondary">
            {t("Cancel")}
          </Button>
        )}
      </div>
    </form>
  );
}

function Roster({
  guild,
  roster,
  presenterNames,
  t,
}: {
  guild: GuildDetail;
  roster: RosterRow[];
  presenterNames: string[];
  t: T;
}) {
  const [identifier, setIdentifier] = useState("");
  const add = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    router.post(
      `${BASE}/${guild.id}/do/add-member/`,
      { identifier },
      { preserveScroll: true, onSuccess: () => setIdentifier("") },
    );
  };
  const remove = (row: RosterRow) => {
    const store = row.kind === "account" ? "members" : "facilitators";
    router.post(`${BASE}/${guild.id}/${store}/${row.id}/do/remove/`, {}, { preserveScroll: true });
  };
  return (
    <div className="card p-6">
      <h2 className="text-lg font-semibold text-foreground mb-1">{t("Presenters")}</h2>
      <p className="text-sm text-foreground-muted mb-4">
        {t("This guild's mark appears beside these people on every programme card they present.")}
      </p>
      <form onSubmit={add} className="mb-6">
        <Field
          name="identifier"
          label={t("Name, email or Discord username")}
          help={t("Imported presenters have no account — pick them by the name on the programme.")}
          required
        >
          <Input
            autoComplete="off"
            list="guild-presenter-suggestions"
            value={identifier}
            onChange={(event) => setIdentifier(event.target.value)}
          />
        </Field>
        <datalist id="guild-presenter-suggestions">
          {presenterNames.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        <div className="mt-3">
          <Button icon={plusOutline} fullWidthMobile={false}>
            {t("Add presenter")}
          </Button>
        </div>
      </form>
      {roster.length > 0 ? (
        <ul className="divide-y divide-border border-t border-border">
          {roster.map((row) => (
            <li key={`${row.kind}-${row.id}`} className="flex items-center gap-3 py-3">
              <Avatar name={row.name} url={row.avatarUrl} size="size-8" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-foreground">
                  {row.name}
                </span>
                {row.subtitle && (
                  <span className="block truncate text-xs text-foreground-muted">
                    {row.subtitle}
                  </span>
                )}
              </span>
              <IconButton
                look="plain"
                className="text-danger hover:text-danger/80"
                icon={xMarkOutline}
                iconClassName="w-4 h-4"
                label={t("Remove %(name)s from this guild", { name: row.name })}
                onClick={() => remove(row)}
              />
            </li>
          ))}
        </ul>
      ) : (
        <p className="border-t border-border pt-4 text-sm text-foreground-muted">
          {t("Nobody in this guild yet.")}
        </p>
      )}
    </div>
  );
}

/** Django's `sphere/panel/guilds/create.html` and `edit.html`: one page, the roster once saved. */
export default function GuildForm({
  shell,
  chrome,
  guild,
  roster,
  presenterNames,
  logoAccept,
}: {
  shell: ShellProps;
  chrome: SphereChrome;
  guild: GuildDetail | null;
  roster: RosterRow[];
  presenterNames: string[];
  logoAccept: string;
}) {
  const { t } = translator(shell.locale);
  const back = (
    <Button href={`${BASE}/`} variant="secondary">
      {t("Back to guilds")}
    </Button>
  );
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="guilds"
      title={guild ? guild.name : t("New guild")}
      subtitle={guild ? `${shell.sphereName} · ${t("Guilds")}` : shell.sphereName}
      actions={guild ? back : undefined}
    >
      {guild ? (
        <div className="panel-bleed grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          <DetailsForm key={guild.id} guild={guild} logoAccept={logoAccept} t={t} />
          <Roster guild={guild} roster={roster} presenterNames={presenterNames} t={t} />
        </div>
      ) : (
        <div className="panel-bleed">
          <DetailsForm guild={null} logoAccept={logoAccept} t={t} />
        </div>
      )}
    </PanelLayout>
  );
}
