import { useT } from "../i18n";

/**
 * Django's `guild_mark.html`: a guild's uploaded mark on a white plate. `title` names the guild
 * on hover and matches `alt` word for word. The plate sits above the card's stretched link so
 * the tooltip can fire.
 */
export function GuildMark({
  guild,
  size = "size-[1.35rem]",
  className = "",
}: {
  guild: { name: string; logoUrl: string } | null;
  size?: string;
  className?: string;
}) {
  const { t } = useT();
  if (guild === null) {
    return null;
  }
  const label = t("Guild: %(name)s").replace("%(name)s", guild.name);
  return (
    <img
      src={guild.logoUrl}
      alt={label}
      title={label}
      width={22}
      height={22}
      loading="lazy"
      className={`${size} ${className} pointer-events-auto z-20 shrink-0 rounded-full bg-white object-contain`}
    />
  );
}

/**
 * Django's `guild_notch.html`: the mark on the avatar's corner. A flagged avatar keeps its
 * warning badge bottom right, so the mark moves to the left.
 */
export function GuildNotch({
  guild,
  flagged,
  ring,
}: {
  guild: { name: string; logoUrl: string } | null;
  flagged: boolean;
  ring: string;
}) {
  const corner = flagged ? "-left-0.75" : "-right-0.75";
  return (
    <GuildMark
      guild={guild}
      size="size-3.5"
      className={`absolute -bottom-0.75 ${corner} ${ring}`}
    />
  );
}
