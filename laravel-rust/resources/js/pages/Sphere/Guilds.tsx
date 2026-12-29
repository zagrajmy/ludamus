import type { MouseEvent } from "react";

import { router } from "@inertiajs/react";

import type { GuildSummary } from "../../generated/GuildSummary";
import type { ShellProps } from "../../layouts/Shell";

import { Icon } from "../../components/Icon";
import { pencilSquareOutline, plusOutline, trashOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { initials } from "../../initials";
import { PanelLayout, type SphereChrome } from "../../layouts/Panel";
import { Button } from "../../tessera/Button";
import { Table } from "../../tessera/Table";

const th = "px-6 py-3 text-left text-xs font-semibold text-foreground tracking-wider";

function GuildMark({ name, logo, size }: { name: string; logo: string; size: string }) {
  if (!logo) {
    return (
      <span
        className={`${size} shrink-0 rounded-full bg-bg-tertiary ring-1 ring-border flex items-center justify-center text-xs font-bold text-foreground-muted`}
        aria-hidden="true"
      >
        {initials(name)}
      </span>
    );
  }
  return (
    <img
      src={`/media/${logo}`}
      alt=""
      loading="lazy"
      className={`${size} shrink-0 rounded-full bg-white object-contain p-0.5 ring-1 ring-border`}
    />
  );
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
    <Button href="/multiverse/panel/guilds/create/" icon={plusOutline}>
      {t("New guild")}
    </Button>
  );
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
        <Table flush>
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
                    <GuildMark name={guild.name} logo={guild.logo} size="size-8" />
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
                    </a>{" "}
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
        </Table>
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
