import { useState } from "react";

import type { Companion } from "../../generated/Companion";
import type { CompanionEcho } from "../../generated/CompanionEcho";
import type { FieldEcho } from "../../generated/FieldEcho";
import type { PartyInvite } from "../../generated/PartyInvite";
import type { PartySummary } from "../../generated/PartySummary";
import type { ProfileSidebar } from "../../generated/ProfileSidebar";
import type { ShellProps } from "../../layouts/Shell";

import { Avatar } from "../../components/Avatar";
import { Icon } from "../../components/Icon";
import {
  arrowPathOutline,
  clockOutline,
  ellipsisHorizontalOutline,
  envelopeOutline,
  linkOutline,
  pencilOutline,
  plusCircleOutline,
  trashOutline,
  userPlusOutline,
  usersOutline,
  xMarkOutline,
} from "../../components/icons";
import { type Translate, translator } from "../../i18n";
import { ProfileLayout, postForm, useConfirm, useUrlDialog } from "../../layouts/Profile";
import { ActionDropdown } from "../../tessera/ActionDropdown";
import { Button, IconButton, Pressable } from "../../tessera/Button";
import { CopyLinkButton } from "../../tessera/Copy";
import { Dialog, dismissDialog } from "../../tessera/Dialog";
import { Field } from "../../tessera/Field";
import { Input } from "../../tessera/Input";

const FOOTER = "modal-footer flex justify-end gap-2 border-t border-border px-6 pt-3";
const DIALOG_SIZE = "w-[calc(100%-2rem)] max-w-md p-0";

/** Closes a dialog its address opened, with Django's exit motion (`data-modal-close`). */
const shut = (dialog: ReturnType<typeof useUrlDialog>) => () => {
  if (dialog.ref.current !== null) dismissDialog(dialog.ref.current);
};

/** Django's `_party_create_modal.html`. */
export function CreatePartyDialog({ t }: { t: (msgid: string) => string }) {
  const dialog = useUrlDialog("new-party");
  return (
    <>
      <Dialog
        ref={dialog.ref}
        id="new-party-modal"
        className={DIALOG_SIZE}
        labelledBy="new-party-modal-title"
        onClose={dialog.onClose}
      >
        <form action="/crowd/profile/parties/do/create" method="post" onSubmit={postForm}>
          <div className="px-6 pt-5 pb-4">
            <h3 id="new-party-modal-title" className="font-semibold text-foreground">
              {t("Create party")}
            </h3>
            <p className="mt-1 text-sm text-foreground-muted">
              {t(
                "Invite friends once it exists. New members approve each session signup unless they allow direct signup.",
              )}
            </p>
            <div className="mt-4">
              <Field name="name" id="party_name" label={t("Party name")} required>
                <Input maxLength={255} />
              </Field>
            </div>
          </div>
          <div className={FOOTER}>
            <Button type="button" variant="secondary" size="btn" onClick={shut(dialog)}>
              {t("Cancel")}
            </Button>
            <Button size="btn">{t("Create party")}</Button>
          </div>
        </form>
      </Dialog>
      <Button
        href="?new-party=1"
        icon={plusCircleOutline}
        aria-controls="new-party-modal"
        aria-haspopup="dialog"
        className="shrink-0"
        onClick={(event) => {
          event.preventDefault();
          dialog.open();
        }}
      >
        {t("Create party")}
      </Button>
    </>
  );
}

/** Django's `invite-modal-<pk>` and `rename-modal-<pk>` on the parties list. */
function LeaderDialogs({
  party,
  invite,
  rename,
  t,
}: {
  party: PartySummary;
  invite: ReturnType<typeof useUrlDialog>;
  rename: ReturnType<typeof useUrlDialog>;
  t: (msgid: string) => string;
}) {
  const base = `/crowd/profile/parties/${party.id}`;
  return (
    <>
      <Dialog
        ref={invite.ref}
        id={`invite-modal-${party.id}`}
        className={DIALOG_SIZE}
        labelledBy={`invite-modal-${party.id}-title`}
        onClose={invite.onClose}
      >
        <form action={`${base}/do/invite`} method="post" onSubmit={postForm}>
          <div className="px-6 pt-5 pb-4">
            <h3 id={`invite-modal-${party.id}-title`} className="font-semibold text-foreground">
              {t("Invite a member")}
            </h3>
            <label className="mt-4 block">
              <span className="block text-sm font-medium text-foreground mb-1.5">
                {t("Email or Discord username")}
              </span>
              <Input name="identifier" required />
              <span className="block text-xs text-foreground-muted mt-1.5">
                {t("Their account email, or the Discord username they signed up with.")}
              </span>
            </label>
          </div>
          <div className={FOOTER}>
            <Button variant="secondary" size="btn" type="button" onClick={shut(invite)}>
              {t("Cancel")}
            </Button>
            <Button size="btn">{t("Send invite")}</Button>
          </div>
        </form>
      </Dialog>
      <Dialog
        ref={rename.ref}
        id={`rename-modal-${party.id}`}
        className={DIALOG_SIZE}
        labelledBy={`rename-modal-${party.id}-title`}
        onClose={rename.onClose}
      >
        <form action={`${base}/do/rename`} method="post" onSubmit={postForm}>
          <div className="px-6 pt-5 pb-4">
            <h3 id={`rename-modal-${party.id}-title`} className="font-semibold text-foreground">
              {t("Rename party")}
            </h3>
            <label className="mt-4 block">
              <span className="block text-sm font-medium text-foreground mb-1.5">
                {t("Party name")}
              </span>
              <Input name="name" defaultValue={party.name} maxLength={255} required />
            </label>
          </div>
          <div className={FOOTER}>
            <Button variant="secondary" size="btn" type="button" onClick={shut(rename)}>
              {t("Cancel")}
            </Button>
            <Button size="btn">{t("Save name")}</Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

function PartyCard({
  party,
  stackLimit,
  t,
  n,
  onDelete,
}: {
  party: PartySummary;
  stackLimit: number;
  t: (msgid: string, vars?: Record<string, string | number>) => string;
  n: (singular: string, plural: string, count: number) => string;
  onDelete: () => void;
}) {
  const invite = useUrlDialog("invite", String(party.id));
  const rename = useUrlDialog("rename", String(party.id));
  const active = party.members.filter((member) => member.status === "active");
  const stack = active.slice(0, stackLimit);
  const overflow = Math.max(0, active.length - stackLimit);
  const count = n("%(counter)s member", "%(counter)s members", active.length);
  const url = `/crowd/profile/parties/${party.id}/`;
  return (
    <div className="card">
      <div className="card-body grid grid-cols-[minmax(0,1fr)_auto] gap-4 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-center">
        <span
          className="order-3 col-span-2 flex -space-x-3 shrink-0 sm:order-1 sm:col-span-1"
          role="img"
          aria-label={count}
        >
          {stack.map((member) => (
            <Avatar
              key={member.membershipId}
              name={member.name}
              url={member.avatarUrl}
              size="size-10"
            />
          ))}
          {overflow > 0 && (
            <span className="size-10 rounded-full border border-white/80 dark:border-neutral-900 bg-bg-tertiary flex items-center justify-center text-xs font-semibold text-foreground-muted shrink-0 tabular-nums">
              +{overflow}
            </span>
          )}
        </span>
        <div className="order-1 min-w-0 sm:order-2">
          <h2 className="text-lg font-semibold leading-tight truncate">
            <a href={url} className="hover:underline">
              {party.name === "" ? t("Your party") : party.name}
            </a>
          </h2>
          <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-foreground-muted">
            <span className="tabular-nums">{count}</span>
            <span>{t("led by %(leader)s", { leader: party.leaderName })}</span>
            <span>{t("created %(created)s", { created: party.created })}</span>
          </p>
        </div>
        <div className="order-2 flex items-start gap-1.5 justify-end sm:order-3 sm:items-center">
          {party.isLeader ? (
            <>
              <a
                href={`?invite=${party.id}`}
                className="btn btn-secondary px-3 py-2 text-sm rounded-xl"
                aria-controls={`invite-modal-${party.id}`}
                aria-haspopup="dialog"
                onClick={(event) => {
                  event.preventDefault();
                  invite.open();
                }}
              >
                <Icon icon={userPlusOutline} className="w-4 h-4" />
                {t("Invite")}
              </a>
              <ActionDropdown
                id={`party-menu-${party.id}`}
                label={t("More actions")}
                look={{
                  trigger: "btn btn-secondary px-2 py-2 text-sm rounded-xl",
                  panel: "absolute right-0 top-full mt-1 z-50",
                  surface:
                    "w-44 rounded-lg border border-border bg-bg-secondary overflow-hidden shadow-(--shadow-elevated)",
                }}
                trigger={<Icon icon={ellipsisHorizontalOutline} className="w-5 h-5" />}
              >
                <a
                  href={`?rename=${party.id}`}
                  className="flex w-full items-center gap-2 px-3.5 py-2.5 text-sm text-left text-foreground-secondary hover:bg-bg-tertiary"
                  aria-controls={`rename-modal-${party.id}`}
                  aria-haspopup="dialog"
                  onClick={(event) => {
                    event.preventDefault();
                    rename.open();
                  }}
                >
                  <Icon icon={pencilOutline} className="w-4 h-4 opacity-60" />
                  {t("Rename")}
                </a>
                <a
                  href={url}
                  className="flex items-center gap-2 px-3.5 py-2.5 text-sm text-foreground-secondary hover:bg-bg-tertiary"
                >
                  <Icon icon={clockOutline} className="w-4 h-4 opacity-60" />
                  {t("History")}
                </a>
                <Pressable
                  className="flex w-full items-center gap-2 px-3.5 py-2.5 text-sm text-left border-t border-border text-danger hover:bg-danger-bg"
                  data-agent-confirm={t("Delete this party? Members keep their own accounts.")}
                  onClick={onDelete}
                >
                  <Icon icon={trashOutline} className="w-4 h-4" />
                  {t("Remove")}
                </Pressable>
              </ActionDropdown>
            </>
          ) : (
            <a href={url} className="btn btn-secondary px-3 py-2 text-sm rounded-xl">
              <Icon icon={clockOutline} className="w-4 h-4" />
              {t("History")}
            </a>
          )}
        </div>
      </div>
      {party.isLeader && <LeaderDialogs party={party} invite={invite} rename={rename} t={t} />}
    </div>
  );
}

/** Django's `user/user/parties.html`: invitations, the viewer's parties and companions. */
/** One companion of Django's `parties.html`: its card, or the inline form that renames it. */
function CompanionCard({
  row,
  echo,
  t,
  ask,
}: {
  row: Companion;
  echo: FieldEcho | null;
  t: Translate["t"];
  ask: ReturnType<typeof useConfirm>["ask"];
}) {
  const claimLink = `/crowd/profile/companions/${row.slug}/do/claim-link`;
  const [editing, setEditing] = useState(echo !== null);
  const error = echo?.error ?? undefined;
  return (
    <div className="rounded-lg bg-bg-tertiary/60 p-3">
      {editing ? (
        <form
          method="post"
          action={`/crowd/profile/companions/${row.slug}/do/update`}
          onSubmit={postForm}
        >
          <Field
            name="name"
            id={`edit_${row.slug}_name`}
            label={t("Display name")}
            required
            help={t(
              "Your public display name that others will see. This can be a nickname and does not need to be your legal name.",
            )}
            error={error}
          >
            <Input defaultValue={echo?.value ?? row.name} />
          </Field>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button size="btn">{t("Save changes")}</Button>
            <Button
              type="button"
              variant="secondary"
              size="btn"
              icon={xMarkOutline}
              onClick={() => setEditing(false)}
            >
              {t("Cancel")}
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <Avatar name={row.name} url={row.avatarUrl} size="size-10" />
            <p className="min-w-0 text-sm font-medium leading-tight">
              <span className="block truncate" data-ph-mask="">
                {row.name}
              </span>
            </p>
          </div>
          <div className="flex gap-1 shrink-0 -mr-1 -mt-1">
            <IconButton
              bare
              className="icon-btn"
              icon={pencilOutline}
              iconClassName="w-3.5 h-3.5"
              label={t("Edit")}
              onClick={() => setEditing(true)}
            />
            {row.claimToken !== "" && (
              <CopyLinkButton
                path={`/crowd/claim/${row.claimToken}/`}
                label={t("Copy claim link")}
                iconClassName="w-3.5 h-3.5"
              />
            )}
            {row.claimToken === "" ? (
              <form method="post" action={claimLink} onSubmit={postForm}>
                <IconButton
                  bare
                  type="submit"
                  className="icon-btn"
                  icon={linkOutline}
                  iconClassName="w-3.5 h-3.5"
                  label={t("Create claim link")}
                  title={t("Create a link so they can claim their profile")}
                />
              </form>
            ) : (
              <IconButton
                bare
                className="icon-btn"
                icon={arrowPathOutline}
                iconClassName="w-3.5 h-3.5"
                label={t("Generate a new claim link")}
                title={t("Generate a new claim link. The old one stops working.")}
                onClick={() =>
                  ask({
                    action: claimLink,
                    message: t("Generate a new claim link? The old one stops working."),
                    confirm: t("Generate new link"),
                  })
                }
              />
            )}
            <IconButton
              bare
              className="icon-btn"
              icon={trashOutline}
              iconClassName="w-3.5 h-3.5"
              label={t("Delete companion")}
              onClick={() =>
                ask({
                  action: `/crowd/profile/companions/${row.slug}/do/delete`,
                  message: t(
                    "Delete companion %(name)s? This also removes their party memberships and enrollments.",
                    { name: row.name },
                  ),
                  confirm: t("Delete companion"),
                })
              }
            />
          </div>
        </div>
      )}
    </div>
  );
}

export default function Parties({
  shell,
  sidebar,
  parties,
  invites,
  companions,
  maxCompanions,
  stackLimit,
  companion,
  editing,
}: {
  shell: ShellProps;
  sidebar: ProfileSidebar;
  parties: PartySummary[];
  invites: PartyInvite[];
  companions: Companion[];
  maxCompanions: number;
  stackLimit: number;
  companion: FieldEcho | null;
  editing: CompanionEcho | null;
}) {
  const { t, n } = translator(shell.locale);
  const confirm = useConfirm();
  const companionDialog = useUrlDialog("add-companion");
  const canAddCompanion = companions.length < maxCompanions;
  return (
    <ProfileLayout
      shell={shell}
      sidebar={sidebar}
      title={t("Parties")}
      closeUrl="/crowd/profile/"
      height="full"
    >
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 mb-4">
        <div>
          <p className="font-semibold">{t("Your parties")}</p>
          <p className="text-sm text-foreground-muted">
            {t(
              "Sign up for sessions together. New members approve each signup unless they allow otherwise.",
            )}
          </p>
        </div>
        <CreatePartyDialog t={t} />
      </div>
      {invites.length > 0 && (
        <div className="rounded-lg bg-bg-tertiary/60 p-4 mb-6">
          <p className="flex items-center gap-1.5 font-semibold text-sm mb-3">
            <Icon icon={envelopeOutline} className="w-4 h-4" />
            {t("Invitations")}
          </p>
          <ul className="flex flex-col gap-3">
            {invites.map((invite) => (
              <li
                key={invite.membershipId}
                className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
              >
                <div className="text-sm">
                  <p>
                    {invite.partyName === ""
                      ? t("%(leader)s invited you to their party", { leader: invite.leaderName })
                      : t("%(leader)s invited you to their party %(party)s", {
                          leader: invite.leaderName,
                          party: invite.partyName,
                        })}
                  </p>
                  <p className="mt-0.5 text-xs text-foreground-muted">
                    {t("They ask before each session signup unless you allow direct signup.")}
                  </p>
                </div>
                <div className="flex gap-2 shrink-0">
                  <form
                    method="post"
                    action={`/crowd/profile/party-invites/${invite.membershipId}/do/accept`}
                    onSubmit={postForm}
                  >
                    <Button size="btn">{t("Join party")}</Button>
                  </form>
                  <form
                    method="post"
                    action={`/crowd/profile/party-invites/${invite.membershipId}/do/decline`}
                    onSubmit={postForm}
                  >
                    <Button variant="secondary" size="btn">
                      {t("Decline")}
                    </Button>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex flex-col gap-3">
        {parties.length === 0 ? (
          <div className="text-center py-8">
            <Icon icon={usersOutline} className="w-10 h-10 mx-auto text-foreground-muted mb-2" />
            <p className="text-foreground-muted font-medium">{t("No party yet")}</p>
            <p className="text-sm text-foreground-muted max-w-sm mx-auto">
              {t(
                "Create a party and invite friends, or add a companion and sign them up yourself.",
              )}
            </p>
          </div>
        ) : (
          parties.map((party) => (
            <PartyCard
              key={party.id}
              party={party}
              stackLimit={stackLimit}
              t={t}
              n={n}
              onDelete={() =>
                confirm.ask({
                  action: `/crowd/profile/parties/${party.id}/do/delete`,
                  message: t("Delete this party? Members keep their own accounts."),
                  confirm: t("Delete party"),
                })
              }
            />
          ))
        )}
      </div>
      <div className="border-t border-border mt-6 pt-4">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 mb-4">
          <div>
            <p className="font-semibold">
              {t("Your companions")}{" "}
              <span className="text-xs font-normal text-foreground-muted">
                ({companions.length}/{maxCompanions})
              </span>
            </p>
            <p className="text-sm text-foreground-muted text-balance">
              {t(
                "Kids, partners, guests: anyone without their own account. You sign them up yourself. They can claim their profile later.",
              )}
            </p>
          </div>
          {canAddCompanion && (
            <a
              href="?add-companion=1"
              className="btn btn-secondary shrink-0"
              aria-controls="add-companion-modal"
              aria-haspopup="dialog"
              onClick={(event) => {
                event.preventDefault();
                companionDialog.open();
              }}
            >
              <Icon icon={plusCircleOutline} className="w-4 h-4" />
              {t("Add companion")}
            </a>
          )}
        </div>
        {!canAddCompanion && (
          <p className="text-xs text-foreground-muted mb-4">
            {t("You can have at most %(max_companions)s companions.", {
              max_companions: maxCompanions,
            })}
          </p>
        )}
        <Dialog
          ref={companionDialog.ref}
          id="add-companion-modal"
          className={DIALOG_SIZE}
          labelledBy="add-companion-modal-title"
          onClose={companionDialog.onClose}
        >
          <form
            action="/crowd/profile/companions/?add-companion=1"
            method="post"
            onSubmit={postForm}
          >
            <div className="px-6 pt-5 pb-4">
              <h3 id="add-companion-modal-title" className="font-semibold text-foreground">
                {t("Add companion")}
              </h3>
              <p className="mt-1 text-sm text-foreground-muted">
                {t(
                  "Someone without their own account. You sign them up; they can claim their profile later.",
                )}
              </p>
              <div className="mt-4">
                <Field
                  name="name"
                  id="companion_name"
                  label={t("Display name")}
                  required
                  help={t(
                    "Your public display name that others will see. This can be a nickname and does not need to be your legal name.",
                  )}
                  error={companion?.error ?? undefined}
                >
                  <Input defaultValue={companion?.value ?? ""} />
                </Field>
              </div>
            </div>
            <div className={FOOTER}>
              <Button type="button" variant="secondary" size="btn" onClick={shut(companionDialog)}>
                {t("Cancel")}
              </Button>
              <Button size="btn">{t("Add companion")}</Button>
            </div>
          </form>
        </Dialog>
        <div className="grid gap-2 sm:grid-cols-2">
          {companions.length === 0 ? (
            <p className="text-sm text-foreground-muted sm:col-span-2">{t("No companions yet.")}</p>
          ) : (
            companions.map((row) => (
              <CompanionCard
                key={row.slug}
                row={row}
                echo={editing?.slug === row.slug ? editing.field : null}
                t={t}
                ask={confirm.ask}
              />
            ))
          )}
        </div>
      </div>
      {confirm.dialog}
    </ProfileLayout>
  );
}
