import { router } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { GuildDetail } from "../../generated/GuildDetail";
import type { ShellProps } from "../../layouts/Shell";

import { trashOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { PanelLayout, type SphereChrome } from "../../layouts/Panel";
import { Button } from "../../tessera/Button";

/** Django's `sphere/panel/guilds/delete.html`. */
export default function GuildDelete({
  shell,
  chrome,
  guild,
  members,
}: {
  shell: ShellProps;
  chrome: SphereChrome;
  guild: GuildDetail;
  members: number;
}) {
  const { t, n } = translator(shell.locale);
  const [busy, setBusy] = useState(false);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    router.post(
      `/multiverse/panel/guilds/${guild.id}/do/delete/`,
      {},
      { onStart: () => setBusy(true), onFinish: () => setBusy(false) },
    );
  };
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="guilds"
      title={t("Delete guild")}
      subtitle={`${shell.sphereName} · ${t("Guilds")}`}
    >
      <div className="panel-bleed">
        <div className="card p-6 max-w-2xl">
          <p className="text-foreground mb-2">
            {t("Delete the guild “%(name)s”?", { name: guild.name })}
          </p>
          <p className="text-sm text-foreground-muted mb-6">
            {n(
              "Its mark stops showing on the programme cards of %(counter)s presenter. Sessions are untouched.",
              "Its mark stops showing on the programme cards of %(counter)s presenters. Sessions are untouched.",
              members,
            )}
          </p>
          <form onSubmit={submit} className="flex items-center gap-3">
            <Button variant="danger" icon={trashOutline} fullWidthMobile={false} disabled={busy}>
              {t("Delete guild")}
            </Button>
            <Button href="/multiverse/panel/guilds/" variant="secondary">
              {t("Cancel")}
            </Button>
          </form>
        </div>
      </div>
    </PanelLayout>
  );
}
