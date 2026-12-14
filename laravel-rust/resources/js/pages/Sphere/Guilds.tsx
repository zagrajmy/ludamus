import type { MouseEvent } from "react";

import { router } from "@inertiajs/react";

import type { GuildSummary } from "../../generated/GuildSummary";
import type { ShellProps } from "../../layouts/Shell";

import { Icon } from "../../components/Icon";
import { pencilSquareOutline, plusOutline, trashOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { PanelLayout, type SphereChrome } from "../../layouts/Panel";

const th = "px-6 py-3 text-left text-xs font-semibold text-foreground tracking-wider";

/** A guild's mark, or nothing: the name beside it says which guild it is. */
export function GuildMark({ logo, size }: { logo: string; size: string }) {
  if (!logo) return null;
  return <img src={`/media/${logo}`} alt="" className={`${size} shrink-0 object-contain`} />;
}

/** Django's `sphere/panel/guilds/list.html`. */
export default function Guilds({
  shell,
  chrome,
  guilds,
}: {
  shell: ShellProps;
  chrome: SphereChrome;
  guilds: GuildSummary[];
}) {
  const { t } = translator(shell.locale);
  const newGuild = (
    <a href="/multiverse/panel/guilds/create/" className="btn btn-primary px-4 py-2 text-sm">
      <Icon icon={plusOutline} className="w-4 h-4" />
      <span className="btn-label">{t("New guild")}</span>
    </a>
  );
  // NOTE: the Edit link is the keyboard's way in; a click anywhere else on the row
  // follows it too, as Django's hoverable rows do.
  const openRow = (event: MouseEvent<HTMLTableRowElement>, id: number) => {
    if ((event.target as HTMLElement).closest("a, button")) return;
    router.visit(`/multiverse/panel/guilds/${id}/edit/`);
  };
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="guilds"
      title={t("Guilds")}
      subtitle={shell.sphereName}
      actions={newGuild}
    >
      {guilds.length > 0 ? (
        <div className="border-b border-border bg-bg-secondary overflow-x-auto">
          <table className="min-w-full divide-y divide-border">
            <caption className="sr-only">{t("Guilds in this sphere")}</caption>
            <thead className="bg-bg-tertiary">
              <tr>
                <th scope="col" className={th}>
                  {t("Guild")}
                </th>
                <th scope="col" className={th}>
                  {t("Presenters")}
                </th>
                <th scope="col" className={`${th} text-right`}>
                  {t("Actions")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {guilds.map((guild) => (
                <tr
                  key={guild.id}
                  className="hover:bg-bg-tertiary cursor-pointer"
                  onClick={(event) => openRow(event, guild.id)}
                >
                  <td className="px-6 py-4 text-sm font-medium text-foreground">
                    <span className="flex items-center gap-3">
                      <GuildMark logo={guild.logo} size="size-8" />
                      {guild.name}
                    </span>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-foreground-secondary tabular-nums">
                    {guild.memberCount}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                    <div role="group" aria-label={t("Row actions")}>
                      <a
                        href={`/multiverse/panel/guilds/${guild.id}/edit/`}
                        className="text-primary hover:text-primary/80 mr-4 inline-flex items-center"
                      >
                        <Icon icon={pencilSquareOutline} className="w-4 h-4 mr-1" />
                        {t("Edit")}
                      </a>
                      <a
                        href={`/multiverse/panel/guilds/${guild.id}/do/delete/`}
                        className="text-danger hover:text-danger/80 inline-flex items-center"
                      >
                        <Icon icon={trashOutline} className="w-4 h-4 mr-1" />
                        {t("Delete")}
                      </a>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="panel-bleed">
          <div className="card p-8 text-center">
            <p className="text-foreground-muted mb-1">{t("No guilds yet.")}</p>
            <p className="text-sm text-foreground-muted mb-4">
              {t(
                "A guild's mark shows beside its members' names on every programme card they present.",
              )}
            </p>
            {newGuild}
          </div>
        </div>
      )}
    </PanelLayout>
  );
}
