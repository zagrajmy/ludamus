import { router } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { BanRow } from "../../generated/BanRow";
import type { ShellProps } from "../../layouts/Shell";

import { Icon } from "../../components/Icon";
import { noSymbolOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout } from "../../layouts/Panel";
import { Button } from "../../tessera/Button";
import { ConfirmDialog } from "../../tessera/Dialog";
import { InfoPopover } from "../../tessera/InfoPopover";
import { Input } from "../../tessera/Input";
import { Table } from "../../tessera/Table";

const th = "px-6 py-3 text-left text-xs font-medium text-foreground-muted uppercase tracking-wider";

/** Django's `panel/bans.html`: the ban form over the people banned from this event. */
export default function Bans({
  shell,
  chrome,
  bans,
}: {
  shell: ShellProps;
  chrome: Chrome;
  bans: BanRow[];
}) {
  const { t } = translator(shell.locale);
  const [identifier, setIdentifier] = useState("");
  const [reason, setReason] = useState("");
  const [removing, setRemoving] = useState<number | null>(null);
  const base = `/panel/event/${chrome.event.slug}/bans`;
  const identifierLabel = t("Username or email");
  const reasonLabel = t("Reason (optional, only you see it)");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    router.post(
      `${base}/`,
      { identifier, reason },
      {
        onSuccess: () => {
          setIdentifier("");
          setReason("");
        },
      },
    );
  };
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="bans"
      title={t("Bans")}
      subtitle={`${chrome.event.name} · ${t("Banned people")}`}
      titleAdornment={
        <InfoPopover
          title={t("What are event bans?")}
          body={t(
            "Event bans are for serious cases — people who are unsafe to have at the event. A banned person cannot enrol in any session: the event simply looks full to them, and they are not told they are banned. For milder discomfort, players can shadowban each other from their own settings instead.",
          )}
        />
      }
    >
      <div className="panel-bleed flex flex-col gap-6">
        <div className="card card-body">
          <h6 className="flex items-center gap-1.5 font-semibold text-sm mb-3">
            <Icon icon={noSymbolOutline} className="w-4 h-4" />
            {t("Ban a person from this event")}
          </h6>
          <form method="post" action={`${base}/`} onSubmit={submit}>
            <div className="flex flex-col sm:flex-row sm:items-start gap-2">
              <div className="grow w-full">
                <label htmlFor="identifier" className="sr-only">
                  {identifierLabel}
                </label>
                <Input
                  id="identifier"
                  name="identifier"
                  required
                  placeholder={identifierLabel}
                  value={identifier}
                  onChange={(event) => setIdentifier(event.target.value)}
                />
              </div>
              <div className="grow w-full">
                <label htmlFor="reason" className="sr-only">
                  {reasonLabel}
                </label>
                <Input
                  id="reason"
                  name="reason"
                  placeholder={reasonLabel}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </div>
              <Button variant="danger">{t("Ban")}</Button>
            </div>
          </form>
        </div>
        {bans.length > 0 ? (
          <Table>
            <thead className="bg-bg-tertiary">
              <tr>
                <th scope="col" className={th}>
                  {t("Person")}
                </th>
                <th scope="col" className={th}>
                  {t("Reason")}
                </th>
                <th scope="col" className={th}>
                  {t("Banned on")}
                </th>
                <th scope="col" className={`${th} text-right`}>
                  {t("Actions")}
                </th>
              </tr>
            </thead>
            <tbody className="bg-bg-secondary divide-y divide-border">
              {bans.map((ban) => (
                <tr key={ban.id}>
                  <td className="px-6 py-3 text-sm font-medium text-foreground" data-ph-mask="">
                    {ban.userName}
                  </td>
                  <td className="px-6 py-3 text-sm text-foreground-muted" data-ph-mask="">
                    {ban.reason || "—"}
                  </td>
                  <td className="px-6 py-3 text-sm text-foreground-muted">{ban.bannedOn}</td>
                  <td className="px-6 py-3 text-right">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      fullWidthMobile={false}
                      onClick={() => setRemoving(ban.id)}
                    >
                      {t("Remove")}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <div className="text-center py-8">
            <Icon icon={noSymbolOutline} className="w-10 h-10 mx-auto text-foreground-muted mb-2" />
            <h5 className="text-foreground-muted font-medium">
              {t("Nobody is banned from this event")}
            </h5>
          </div>
        )}
      </div>
      <ConfirmDialog
        open={removing !== null}
        message={t("Remove this ban?")}
        labels={{ title: t("Please confirm"), cancel: t("Cancel"), confirm: t("Confirm") }}
        onClose={() => setRemoving(null)}
        onConfirm={() => {
          if (removing !== null) router.post(`${base}/${removing}/do/delete`);
        }}
      />
    </PanelLayout>
  );
}
