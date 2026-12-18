import { Icon, type IconData } from "./Icon";

/**
 * Django's `status_hero.html`: an icon in a rounded tile, a heading and a muted lead. An error
 * code switches to the compact variant, with the code beside the tile.
 */
export function StatusHero({
  icon,
  iconColor,
  errorCode = "",
  heading,
  lead,
}: {
  icon: IconData;
  iconColor: string;
  errorCode?: string;
  heading: string;
  lead: string;
}) {
  const compact = errorCode !== "";
  return (
    <>
      <div className={compact ? "mb-6 flex items-center gap-4" : "mb-6"}>
        <div className="w-16 h-16 rounded-2xl flex items-center justify-center bg-white dark:bg-neutral-900">
          <Icon icon={icon} className={`w-8 h-8 ${iconColor}`} />
        </div>
        {compact && <span className="text-6xl font-bold text-foreground-muted">{errorCode}</span>}
      </div>
      <h1 className={`${compact ? "text-2xl" : "text-3xl"} font-bold mb-3 text-foreground`}>
        {heading}
      </h1>
      <p className={`${compact ? "mb-2" : "text-lg mb-6"} text-foreground-muted`}>{lead}</p>
    </>
  );
}
