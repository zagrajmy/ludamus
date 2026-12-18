import { router, usePage } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { GuildDetail } from "../../generated/GuildDetail";
import type { RosterRow } from "../../generated/RosterRow";
import type { ShellProps } from "../../layouts/Shell";

import { Dropzone, type Picked } from "../../components/Dropzone";
import { Icon } from "../../components/Icon";
import { checkOutline, plusOutline, xMarkOutline } from "../../components/icons";
import { RequiredMark } from "../../components/RequiredMark";
import { type Translate, translator } from "../../i18n";
import { PanelLayout, type SphereChrome } from "../../layouts/Panel";

type T = Translate["t"];

const INPUT =
  "w-full border border-border rounded-lg px-4 py-2 focus:outline-none focus:ring-2 focus:ring-primary";
const LABEL = "block text-sm font-medium text-foreground-secondary mb-1";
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
    <form onSubmit={submit} className="card p-6">
      {guild && (
        <h2 className="text-lg font-semibold text-foreground mb-4">{t("Guild details")}</h2>
      )}
      <div className="space-y-6">
        <div>
          <label htmlFor="id_name" className={LABEL}>
            {t("Guild name")}
            <RequiredMark t={t} />
          </label>
          <input
            id="id_name"
            name="name"
            type="text"
            required
            maxLength={255}
            defaultValue={guild?.name ?? ""}
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={errors.name ? "id_name_error" : undefined}
            className={INPUT}
          />
          {errors.name && (
            <p id="id_name_error" className="mt-1 text-sm text-danger">
              {errors.name}
            </p>
          )}
        </div>
        <div>
          <p className={LABEL}>{t("Logo")}</p>
          <Dropzone
            id="id_logo"
            name="logo"
            label={t("Logo")}
            accept={logoAccept}
            initialUrl={guild?.logo ? `/media/${guild.logo}` : ""}
            initialName={guild?.logoOriginalName ?? ""}
            error={errors.logo}
            contain
            onPick={setLogo}
            t={t}
          />
          <p className="mt-1 text-xs text-foreground-muted">
            {t(
              "The mark shown beside members' names on programme cards. Square, one colour, no lettering — it renders as small as 14 px. Max 8 MB. SVG, PNG, WebP, JPG, or AVIF.",
            )}
          </p>
        </div>
      </div>
      <div className="mt-6">
        <button type="submit" className="btn btn-primary px-4 py-2 text-sm" disabled={busy}>
          <Icon icon={guild ? checkOutline : plusOutline} className="w-4 h-4" />
          <span className="btn-label">{guild ? t("Save") : t("Create guild")}</span>
        </button>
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
        <label htmlFor="id_identifier" className={LABEL}>
          {t("Name, email or Discord username")}
        </label>
        <input
          id="id_identifier"
          name="identifier"
          type="text"
          required
          autoComplete="off"
          list="guild-presenter-suggestions"
          value={identifier}
          onChange={(event) => setIdentifier(event.target.value)}
          aria-describedby="id_identifier_help"
          className={INPUT}
        />
        <p id="id_identifier_help" className="mt-1 text-xs text-foreground-muted">
          {t("Imported presenters have no account — pick them by the name on the programme.")}
        </p>
        <datalist id="guild-presenter-suggestions">
          {presenterNames.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        <div className="mt-3">
          <button type="submit" className="btn btn-primary px-4 py-2 text-sm">
            <Icon icon={plusOutline} className="w-4 h-4" />
            <span className="btn-label">{t("Add presenter")}</span>
          </button>
        </div>
      </form>
      {roster.length > 0 ? (
        <ul className="divide-y divide-border border-t border-border">
          {roster.map((row) => (
            <li key={`${row.kind}-${row.id}`} className="flex items-center gap-3 py-3">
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
              <button
                type="button"
                onClick={() => remove(row)}
                className="icon-btn text-danger hover:text-danger/80"
              >
                <Icon icon={xMarkOutline} className="w-4 h-4" />
                <span className="sr-only">
                  {t("Remove %(name)s from this guild", { name: row.name })}
                </span>
              </button>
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
    <a href={`${BASE}/`} className="btn btn-secondary px-4 py-2 text-sm">
      <span className="btn-label">{t("Back to guilds")}</span>
    </a>
  );
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="guilds"
      title={guild ? guild.name : t("New guild")}
      subtitle={`${shell.sphereName} · ${t("Guilds")}`}
      actions={back}
    >
      {guild ? (
        <div className="panel-bleed grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          <DetailsForm key={guild.id} guild={guild} logoAccept={logoAccept} t={t} />
          <Roster guild={guild} roster={roster} presenterNames={presenterNames} t={t} />
        </div>
      ) : (
        <div className="panel-bleed max-w-2xl">
          <DetailsForm guild={null} logoAccept={logoAccept} t={t} />
        </div>
      )}
    </PanelLayout>
  );
}
