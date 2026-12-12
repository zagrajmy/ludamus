import type { EventMap } from "../generated/EventMap";
import type { MapTreeNode } from "../generated/MapTreeNode";
import type { Translate } from "../i18n";

import { Icon } from "../components/Icon";
import { arrowLeftMini, folderMini, mapOutline, mapPinMini } from "../components/icons";
import { translator } from "../i18n";
import { Shell, type ShellProps } from "../layouts/Shell";

/** Django's `event/_map_tree_node.html`: an attached venue links into the filtered schedule. */
function TreeNode({ node, scheduleUrl }: { node: MapTreeNode; scheduleUrl: string }) {
  return (
    <li>
      <span className="flex items-center gap-1.5 py-0.5">
        <Icon
          icon={node.children.length > 0 ? folderMini : mapPinMini}
          className="size-4 shrink-0 text-foreground-muted/70"
        />
        {node.attached ? (
          <a
            href={`${scheduleUrl}?space=${node.id}#schedule-region`}
            className="truncate font-medium text-foreground underline decoration-dotted underline-offset-4 hover:text-primary"
          >
            {node.name}
          </a>
        ) : (
          <span className="truncate text-foreground-muted">{node.name}</span>
        )}
      </span>
      {node.children.length > 0 && (
        <ul className="ml-2 flex flex-col gap-0.5 border-l border-border pl-3">
          {node.children.map((child) => (
            <TreeNode key={child.id} node={child} scheduleUrl={scheduleUrl} />
          ))}
        </ul>
      )}
    </li>
  );
}

/** Django's `event/_map_card.html`, as a viewer sees it. */
function MapCard({
  map,
  first,
  scheduleUrl,
  t,
}: {
  map: EventMap;
  first: boolean;
  scheduleUrl: string;
  t: Translate["t"];
}) {
  return (
    <section id={`map-${map.id}`} className="scroll-mt-24" aria-labelledby={`map-${map.id}-title`}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 id={`map-${map.id}-title`} className="text-xl font-bold text-foreground">
          {map.name}
        </h2>
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem] lg:gap-6">
        <div className="flex min-w-0 flex-wrap gap-4 self-start max-sm:breakout">
          {map.pages.map((page, index) => {
            const alt =
              map.pages.length > 1
                ? t("%(name)s, page %(number)s", { name: map.name, number: index + 1 })
                : map.name;
            return (
              <a
                key={page}
                href={`/media/${page}`}
                target="_blank"
                rel="noopener"
                className="block min-w-64 grow basis-80 overflow-hidden bg-bg-secondary sm:rounded-3xl sm:shadow-(--shadow-elevated)"
              >
                <img
                  src={`/media/${page}`}
                  alt={alt}
                  loading={first && index === 0 ? "eager" : "lazy"}
                  className="w-full h-auto"
                />
              </a>
            );
          })}
        </div>
        {map.tree.length > 0 && (
          <nav className="min-w-0 text-sm" aria-label={t("Venues on %(name)s", { name: map.name })}>
            <ul className="flex flex-col gap-0.5">
              {map.tree.map((node) => (
                <TreeNode key={node.id} node={node} scheduleUrl={scheduleUrl} />
              ))}
            </ul>
          </nav>
        )}
      </div>
    </section>
  );
}

/** Django's `event/maps.html`. */
export default function EventMaps({
  shell,
  eventName,
  eventSlug,
  maps,
}: {
  shell: ShellProps;
  eventName: string;
  eventSlug: string;
  maps: EventMap[];
}) {
  const { t } = translator(shell.locale);
  const scheduleUrl = `/event/${eventSlug}/`;
  return (
    <Shell shell={shell}>
      <div className="relative mb-6 sm:mb-8">
        <a
          href={scheduleUrl}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-foreground-muted hover:text-foreground"
        >
          <Icon icon={arrowLeftMini} className="size-4" />
          {eventName}
        </a>
        <div className="mt-2 flex items-center justify-between gap-4">
          <h1 className="text-3xl sm:text-4xl font-bold text-foreground">{t("Maps")}</h1>
        </div>
      </div>
      {maps.length > 0 ? (
        <div className="relative flex flex-col gap-10 sm:gap-14">
          {maps.map((map, index) => (
            <MapCard key={map.id} map={map} first={index === 0} scheduleUrl={scheduleUrl} t={t} />
          ))}
        </div>
      ) : (
        <div className="relative rounded-3xl bg-bg-secondary shadow-(--shadow-elevated) p-8 text-center">
          <div className="mb-4">
            <Icon icon={mapOutline} className="w-12 h-12 text-foreground-muted mx-auto" />
          </div>
          <p className="text-foreground-muted mb-4">
            {t("The organizers haven't added any maps yet.")}
          </p>
          <a href={scheduleUrl} className="btn btn-secondary">
            {t("Back to the program")}
          </a>
        </div>
      )}
    </Shell>
  );
}
