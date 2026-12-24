import { router, usePage } from "@inertiajs/react";

import type { GuildMark } from "../generated/GuildMark";

import { type Translate } from "../i18n";
import { ActionDropdown } from "../tessera/ActionDropdown";
import { Pressable } from "../tessera/Button";
import { Icon } from "./Icon";
import { plusOutline } from "./icons";

const ITEM =
  "flex w-full items-center gap-2 px-4 py-2 text-left text-sm text-foreground-secondary hover:bg-bg-tertiary";

/** Django's `components/guild_mark.html`: the uploaded mark on a white plate, or nothing. */
export function GuildMarkImage({
  guild,
  size,
  t,
}: {
  guild: GuildMark;
  size: string;
  t: Translate["t"];
}) {
  if (!guild.logo) return null;
  const label = t("Guild: %(name)s", { name: guild.name });
  return (
    <img
      src={`/media/${guild.logo}`}
      alt={label}
      title={label}
      width={22}
      height={22}
      loading="lazy"
      className={`${size} shrink-0 rounded-full bg-white object-contain`}
    />
  );
}

/** Django's `panel/parts/_facilitator_guild_attach.html`: the way into a guild for a
 * facilitator who has none, posting back to the page it was opened on. */
export function GuildAttach({
  action,
  name,
  options,
  t,
}: {
  action: string;
  name: string;
  options: GuildMark[];
  t: Translate["t"];
}) {
  const next = usePage().url;
  return (
    <ActionDropdown
      label={t("Attach %(name)s to a guild", { name })}
      haspopup
      look={{
        root: "relative inline-block align-middle",
        trigger: "icon-btn",
        panel: "absolute left-0 z-10 mt-2",
        surface: "w-56 rounded-lg border border-border bg-bg-secondary py-1 shadow-lg",
      }}
      trigger={<Icon icon={plusOutline} className="w-4 h-4" />}
    >
      {options.length > 0 ? (
        options.map((option) => (
          // A button rather than a form: the edit page renders this inside its own form.
          <Pressable
            key={option.id}
            className={ITEM}
            onClick={() => router.post(action, { guild_pk: String(option.id), next })}
          >
            <GuildMarkImage guild={option} size="size-4" t={t} />
            {option.name}
          </Pressable>
        ))
      ) : (
        <p className="px-4 py-2 text-sm text-foreground-muted">
          {t("This sphere has no guilds yet.")}
        </p>
      )}
      <hr className="my-1 border-border" />
      <a href="/multiverse/panel/guilds/create/" className={ITEM}>
        <Icon icon={plusOutline} className="w-4 h-4" />
        {t("New guild")}
      </a>
    </ActionDropdown>
  );
}
