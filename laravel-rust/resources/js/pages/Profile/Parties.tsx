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
  clipboardDocumentOutline,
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
import {
  DIALOG,
  INPUT,
  ProfileLayout,
  postForm,
  useConfirm,
  useUrlDialog,
} from "../../layouts/Profile";
import { Button } from "../../tessera/Button";
import { Input } from "../../tessera/Input";

const FOOTER = "modal-footer flex justify-end gap-2 border-t border-border px-6 py-3";

/** Django's `_party_create_modal.html`. */
export function CreatePartyDialog({ t }: { t: (msgid: string) => string }) {
  const dialog = useUrlDialog("new-party");
  return (
    <>
      <dialog
        ref={dialog.ref}
        id="new-party-modal"
        className={DIALOG}
        aria-labelledby="new-party-modal-title"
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
              <label
                htmlFor="party_name"
                className="block text-sm font-medium text-foreground-secondary mb-1"
              >
                {t("Party name")}
              </label>
              <input id="party_name" name="name" maxLength={255} required className={INPUT} />
            </div>
          </div>
          <div className={FOOTER}>
            <button type="button" className="btn btn-secondary" onClick={dialog.close}>
              {t("Cancel")}
            </button>
            <button type="submit" className="btn btn-primary">
              {t("Create party")}
            </button>
          </div>
        </form>
      </dialog>
      <a
        href="?new-party=1"
        className="btn btn-primary shrink-0"
        aria-controls="new-party-modal"
        aria-haspopup="dialog"
        onClick={(event) => {
          event.preventDefault();
          dialog.open();
        }}
      >
        <Icon icon={plusCircleOutline} className="w-4 h-4" />
        <span className="btn-label">{t("Create party")}</span>
      </a>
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
      <dialog
        ref={invite.ref}
        id={`invite-modal-${party.id}`}
        className={DIALOG}
        aria-labelledby={`invite-modal-${party.id}-title`}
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
            <Button variant="secondary" size="btn" type="button" onClick={invite.close}>
              {t("Cancel")}
            </Button>
            <Button size="btn">{t("Send invite")}</Button>
          </div>
        </form>
      </dialog>
      <dialog
        ref={rename.ref}
        id={`rename-modal-${party.id}`}
        className={DIALOG}
        aria-labelledby={`rename-modal-${party.id}-title`}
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
            <Button variant="secondary" size="btn" type="button" onClick={rename.close}>
              {t("Cancel")}
            </Button>
            <Button size="btn">{t("Save name")}</Button>
          </div>
        </form>
      </dialog>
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
  const [menu, setMenu] = useState(false);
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
              <div className="relative">
                <button
                  type="button"
                  className="btn btn-secondary px-2 py-2 text-sm rounded-xl"
                  aria-controls={`party-menu-${party.id}`}
                  aria-expanded={menu}
                  aria-label={t("More actions")}
                  onClick={() => setMenu(!menu)}
                >
                  <Icon icon={ellipsisHorizontalOutline} className="w-5 h-5" />
                </button>
                <div
                  id={`party-menu-${party.id}`}
                  hidden={!menu}
                  className="absolute right-0 top-full mt-1 z-50"
                >
                  <div className="w-44 rounded-lg border border-border bg-bg-secondary overflow-hidden shadow-(--shadow-elevated)">
                    <a
                      href={`?rename=${party.id}`}
                      className="flex w-full items-center gap-2 px-3.5 py-2.5 text-sm text-left text-foreground-secondary hover:bg-bg-tertiary"
                      aria-controls={`rename-modal-${party.id}`}
                      aria-haspopup="dialog"
                      onClick={(event) => {
                        event.preventDefault();
                        setMenu(false);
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
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 px-3.5 py-2.5 text-sm text-left border-t border-border text-danger hover:bg-danger-bg"
                      onClick={() => {
                        setMenu(false);
                        onDelete();
                      }}
                    >
                      <Icon icon={trashOutline} className="w-4 h-4" />
                      {t("Remove")}
                    </button>
                  </div>
                </div>
              </div>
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
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(echo !== null);
  const field = `companion_${row.slug}_name`;
  const error = echo?.error ?? null;
  return (
    <div className="rounded-lg bg-bg-tertiary/60 p-3">
      {editing ? (
        <form
          method="post"
          action={`/crowd/profile/companions/${row.slug}/do/update`}
          onSubmit={postForm}
        >
          <div className="mb-4">
            <label
              htmlFor={field}
              className="block text-sm font-medium text-foreground-secondary mb-1"
            >
              {t("Display name")}
            </label>
            <input
              id={field}
              name="name"
              required
              defaultValue={echo?.value ?? row.name}
              aria-invalid={error !== null}
              aria-describedby={`${field}_helptext`}
              className={INPUT}
            />
            {error !== null && <p className="mt-1 text-sm text-danger">{error}</p>}
            <p id={`${field}_helptext`} className="mt-1 text-xs text-foreground-muted">
              {t(
                "Your public display name that others will see. This can be a nickname and does not need to be your legal name.",
              )}
            </p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <button type="submit" className="btn btn-primary">
              {t("Save changes")}
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setEditing(false)}>
              <Icon icon={xMarkOutline} className="w-4 h-4" />
              {t("Cancel")}
            </button>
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
            <button type="button" className="icon-btn" onClick={() => setEditing(true)}>
              <Icon icon={pencilOutline} className="w-3.5 h-3.5" />
              <span className="sr-only">{t("Edit")}</span>
            </button>
            {row.claimToken !== "" && (
              <button
                type="button"
                className="icon-btn relative"
                data-ph-no-capture=""
                title={t("Copy claim link")}
                onClick={() => {
                  const link = `${window.location.origin}/crowd/claim/${row.claimToken}/`;
                  void navigator.clipboard.writeText(link).then(() => {
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 1600);
                  });
                }}
              >
                <Icon icon={clipboardDocumentOutline} className="w-3.5 h-3.5" />
                <span className="sr-only">{t("Copy claim link")}</span>
                <span
                  role="status"
                  aria-live="polite"
                  data-show={copied ? "" : undefined}
                  className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 -translate-x-1/2 whitespace-nowrap rounded-md bg-bg-secondary px-2 py-1 text-xs font-medium text-foreground shadow-(--shadow-card) ring-1 ring-border opacity-0 data-[show]:opacity-100"
                >
                  {copied ? t("Copied!") : ""}
                </span>
              </button>
            )}
            {row.claimToken === "" ? (
              <form method="post" action={claimLink} onSubmit={postForm}>
                <button
                  type="submit"
                  className="icon-btn"
                  title={t("Create a link so they can claim their profile")}
                >
                  <Icon icon={linkOutline} className="w-3.5 h-3.5" />
                  <span className="sr-only">{t("Create claim link")}</span>
                </button>
              </form>
            ) : (
              <button
                type="button"
                className="icon-btn"
                title={t("Generate a new claim link. The old one stops working.")}
                onClick={() =>
                  ask({
                    action: claimLink,
                    message: t("Generate a new claim link? The old one stops working."),
                    confirm: t("Generate new link"),
                  })
                }
              >
                <Icon icon={arrowPathOutline} className="w-3.5 h-3.5" />
                <span className="sr-only">{t("Generate a new claim link")}</span>
              </button>
            )}
            <button
              type="button"
              className="icon-btn"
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
            >
              <Icon icon={trashOutline} className="w-3.5 h-3.5" />
              <span className="sr-only">{t("Delete companion")}</span>
            </button>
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
                    <button type="submit" className="btn btn-primary">
                      {t("Join party")}
                    </button>
                  </form>
                  <form
                    method="post"
                    action={`/crowd/profile/party-invites/${invite.membershipId}/do/decline`}
                    onSubmit={postForm}
                  >
                    <button type="submit" className="btn btn-secondary">
                      {t("Decline")}
                    </button>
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
        <dialog
          ref={companionDialog.ref}
          id="add-companion-modal"
          className={DIALOG}
          aria-labelledby="add-companion-modal-title"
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
                <label
                  htmlFor="companion_name"
                  className="block text-sm font-medium text-foreground-secondary mb-1"
                >
                  {t("Display name")}
                </label>
                <input
                  id="companion_name"
                  name="name"
                  required
                  defaultValue={companion?.value ?? ""}
                  aria-invalid={companion?.error !== null && companion?.error !== undefined}
                  aria-describedby="companion_name_helptext"
                  className={INPUT}
                />
                {companion?.error !== null && companion?.error !== undefined && (
                  <p className="mt-1 text-sm text-danger">{companion.error}</p>
                )}
                <p id="companion_name_helptext" className="mt-1 text-xs text-foreground-muted">
                  {t(
                    "Your public display name that others will see. This can be a nickname and does not need to be your legal name.",
                  )}
                </p>
              </div>
            </div>
            <div className={FOOTER}>
              <button type="button" className="btn btn-secondary" onClick={companionDialog.close}>
                {t("Cancel")}
              </button>
              <button type="submit" className="btn btn-primary">
                {t("Add companion")}
              </button>
            </div>
          </form>
        </dialog>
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
