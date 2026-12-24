import type { Session } from "./schedule";

import { useT } from "../../i18n";
import { Icon } from "../Icon";
import { mapMini } from "../icons";

/**
 * Django's `_session_location.html`: the venue path, each filterable step a link to that filter.
 * `mapId` is Django's `show_map_link`: the plan the room is drawn on, offered in the dialog only.
 */
export function Location({
  session,
  slug,
  mapId = null,
}: {
  session: Session;
  slug: string;
  mapId?: number | null;
}) {
  const { t } = useT();
  const last = session.crumbs.length - 1;
  return (
    <>
      <span className="flex min-w-0 items-baseline" title={session.path}>
        {session.crumbs.map((crumb, index) => {
          const shrink = index === last ? "min-w-0" : "min-w-[3ch] shrink-[100000]";
          return (
            <span key={`${index}-${crumb.name}`} className="contents">
              {index > 0 && (
                <span aria-hidden="true" className="shrink-0 whitespace-pre">
                  {" > "}
                </span>
              )}
              {crumb.filter === null ? (
                <span className={`truncate ${shrink}`}>{crumb.name}</span>
              ) : (
                <a
                  href={`/event/${slug}/?space=${crumb.filter}#schedule-region`}
                  className={`pointer-events-auto truncate underline decoration-dotted underline-offset-4 hover:text-primary ${shrink}`}
                >
                  {crumb.name}
                </a>
              )}
            </span>
          );
        })}
      </span>
      {mapId !== null && (
        <a
          href={`/event/${slug}/maps/#map-${mapId}`}
          title={t("Show on map")}
          className="inline-flex shrink-0 rounded text-foreground-muted/70 hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          <Icon icon={mapMini} className="size-4" />
          <span className="sr-only">{t("Show on map")}</span>
        </a>
      )}
    </>
  );
}
