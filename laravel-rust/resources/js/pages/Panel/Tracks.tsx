import { router } from "@inertiajs/react";
import { useState } from "react";

import type { TrackSummary as Track } from "../../generated/TrackSummary";
import type { ShellProps } from "../../layouts/Shell";

import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Icon, type IconData } from "../../components/Icon";
import { mapPinMini, plusOutline, userMini } from "../../components/icons";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout } from "../../layouts/Panel";

const th = "px-6 py-3 text-left text-xs font-medium text-foreground-muted uppercase tracking-wider";
const badge = "inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium";

/** Django's `components/pill_list.html`: three pills, then a "+N" that names the rest. */
function PillList({ items, icon, none }: { items: string[]; icon: IconData; none: string }) {
  if (items.length === 0) {
    return (
      <span className="text-foreground-muted">
        <span aria-hidden="true">—</span>
        <span className="sr-only">{none}</span>
      </span>
    );
  }
  const rest = items.slice(3);
  return (
    <ul className="flex min-w-0 flex-wrap items-center gap-1">
      {items.slice(0, 3).map((value) => (
        <li key={value} className="flex min-w-0">
          <span
            className="inline-flex min-w-0 items-center gap-1 rounded-2xl font-medium max-w-[200px] bg-warm-200/80 dark:bg-neutral-700 text-warm-700 dark:text-neutral-300 text-xs px-2 py-0.5"
            title={value}
          >
            <Icon icon={icon} className="size-3.5 shrink-0 opacity-80" />
            <span className="truncate">{value}</span>
          </span>
        </li>
      ))}
      {rest.length > 0 && (
        <li className="flex">
          <span
            className="inline-flex items-center rounded-2xl bg-warm-200/80 dark:bg-neutral-700 text-warm-700 dark:text-neutral-300 text-xs px-2 py-0.5 font-medium"
            title={rest.join(", ")}
          >
            +{rest.length}
            <span className="sr-only">: {rest.join(", ")}</span>
          </span>
        </li>
      )}
    </ul>
  );
}

/** Django's `panel/tracks.html`: each track with its visibility, spaces and organizers. */
export default function Tracks({
  shell,
  chrome,
  tracks,
}: {
  shell: ShellProps;
  chrome: Chrome;
  tracks: Track[];
}) {
  const { t, tc } = translator(shell.locale);
  const [pending, setPending] = useState<string | null>(null);
  const base = `/panel/event/${chrome.event.slug}/tracks`;
  const newTrack = (
    <a href={`${base}/create/`} className="btn btn-primary px-4 py-2 text-sm">
      <Icon icon={plusOutline} className="w-4 h-4" />
      <span className="btn-label">{t("New Track")}</span>
    </a>
  );
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="tracks"
      title={t("Tracks")}
      subtitle={`${chrome.event.name} · ${t("Tracks")}`}
      actions={newTrack}
    >
      {tracks.length > 0 ? (
        // NOTE: on a phone a row stacks: name beside its visibility, then its spaces and
        // organizers, then the actions.
        <div className="border-b border-border bg-bg-secondary">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-border max-sm:block" role="table">
              <thead className="bg-bg-tertiary max-sm:sr-only" role="rowgroup">
                <tr role="row">
                  <th scope="col" role="columnheader" className={th}>
                    {tc("place", "Name")}
                  </th>
                  <th scope="col" role="columnheader" className={th}>
                    {t("Visibility")}
                  </th>
                  <th scope="col" role="columnheader" className={th}>
                    {t("Spaces")}
                  </th>
                  <th scope="col" role="columnheader" className={th}>
                    {t("Organizers")}
                  </th>
                  <th scope="col" role="columnheader" className={`${th} text-right`}>
                    {t("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody
                className="bg-bg-secondary divide-y divide-border max-sm:block"
                role="rowgroup"
              >
                {tracks.map((track) => (
                  <tr
                    key={track.slug}
                    role="row"
                    className="hover:bg-bg-tertiary max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:items-start max-sm:gap-x-3 max-sm:gap-y-2 max-sm:p-4"
                  >
                    <td
                      role="cell"
                      className="px-6 py-4 text-sm font-medium text-foreground max-sm:p-0 max-sm:text-base"
                    >
                      {track.name}
                    </td>
                    <td role="cell" className="px-6 py-4 whitespace-nowrap text-sm max-sm:p-0">
                      {track.isPublic ? (
                        <span className={`${badge} bg-success-bg text-success-text`}>
                          {t("Public")}
                        </span>
                      ) : (
                        <span className={`${badge} bg-warning-bg text-warning-text`}>
                          {t("Private")}
                        </span>
                      )}
                    </td>
                    <td
                      role="cell"
                      className={`px-6 py-4 text-sm max-sm:col-span-2 max-sm:p-0${track.spaceNames.length === 0 ? " max-sm:hidden" : ""}`}
                    >
                      <PillList items={track.spaceNames} icon={mapPinMini} none={t("None")} />
                    </td>
                    <td
                      role="cell"
                      className={`px-6 py-4 text-sm max-sm:col-span-2 max-sm:p-0${track.managerNames.length === 0 ? " max-sm:hidden" : ""}`}
                      data-ph-mask
                    >
                      <PillList items={track.managerNames} icon={userMini} none={t("None")} />
                    </td>
                    <td
                      role="cell"
                      className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium max-sm:col-span-2 max-sm:p-0 max-sm:pt-1 max-sm:text-left"
                    >
                      <a
                        href={`${base}/${track.slug}/edit/`}
                        data-row-action
                        className="text-primary hover:text-primary/80 mr-4"
                      >
                        {t("Edit")}
                      </a>
                      <button
                        type="button"
                        onClick={() => setPending(track.slug)}
                        className="text-danger hover:text-danger/80"
                      >
                        {t("Delete")}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="panel-bleed">
          <div className="card p-8 text-center">
            <p className="text-foreground-muted mb-4">
              {t("No tracks yet. Add a track to organize proposals by thematic area.")}
            </p>
            {newTrack}
          </div>
        </div>
      )}
      <ConfirmDialog
        open={pending !== null}
        message={t("Are you sure you want to delete this track?")}
        labels={{ title: t("Please confirm"), cancel: t("Cancel"), confirm: t("Confirm") }}
        onClose={() => setPending(null)}
        onConfirm={() => {
          if (pending) router.post(`${base}/${pending}/do/delete`);
        }}
      />
    </PanelLayout>
  );
}
