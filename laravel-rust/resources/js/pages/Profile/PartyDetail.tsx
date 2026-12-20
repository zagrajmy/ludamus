import type { FieldEcho } from "../../generated/FieldEcho";
import type { MemberContact } from "../../generated/MemberContact";
import type { PartyHistoryGroup } from "../../generated/PartyHistoryGroup";
import type { PartyListing } from "../../generated/PartyListing";
import type { PartyMember } from "../../generated/PartyMember";
import type { PartySummary } from "../../generated/PartySummary";
import type { ProfileSidebar } from "../../generated/ProfileSidebar";
import type { ShellProps } from "../../layouts/Shell";

import { Avatar } from "../../components/Avatar";
import { Card } from "../../components/event/CardGrid";
import { Icon } from "../../components/Icon";
import {
  arrowLeftOutline,
  pencilOutline,
  trashOutline,
  userGroupOutline,
  userMinusOutline,
  userPlusOutline,
} from "../../components/icons";
import { translator } from "../../i18n";
import {
  type Confirmation,
  DIALOG,
  INPUT,
  ProfileLayout,
  postForm,
  useConfirm,
  useUrlDialog,
} from "../../layouts/Profile";
import { CopyLinkButton } from "../../tessera/Copy";

type T = (msgid: string, vars?: Record<string, string | number>) => string;

const FOOTER = "modal-footer flex justify-end gap-2 border-t border-border px-6 py-3";
const SMALL_BUTTON = "btn btn-secondary px-3 py-2 text-sm rounded-xl";

/** The cards here are plain links to the event page; nothing opens in place. */
function ignoreOpen() {}

function roleLine(party: PartySummary, member: PartyMember, t: T) {
  if (member.isLeader) return t("leader");
  if (member.status === "invited") return t("invited");
  if (member.isLoginLess) return t("companion");
  if (party.isLeader) {
    return member.consentMode === "accept_by_default"
      ? t("direct signup allowed")
      : t("must approve each signup");
  }
  if (member.isViewer) {
    return member.consentMode === "accept_invites"
      ? t("We ask before each signup")
      : t("Can sign you up without asking");
  }
  return null;
}

function MemberActions({
  party,
  member,
  t,
  ask,
}: {
  party: PartySummary;
  member: PartyMember;
  t: T;
  ask: (confirmation: Confirmation) => void;
}) {
  const base = `/crowd/profile/parties/${party.id}`;
  if (member.isManagedByViewer && !party.isLeader) {
    return (
      <>
        {member.claimToken !== "" && (
          <CopyLinkButton
            path={`/crowd/claim/${member.claimToken}/`}
            label={t("Copy claim link")}
            iconClassName="w-3.5 h-3.5"
          />
        )}
        <button
          type="button"
          className="icon-btn"
          onClick={() =>
            ask({
              action: `/crowd/profile/companions/${member.slug}/do/delete`,
              message: t(
                "Delete companion %(name)s? This also removes their party memberships and enrollments.",
                { name: member.name },
              ),
              confirm: t("Delete companion"),
            })
          }
        >
          <Icon icon={trashOutline} className="w-3.5 h-3.5" />
          <span className="sr-only">{t("Delete companion")}</span>
        </button>
      </>
    );
  }
  if (!party.isLeader && member.isViewer && !member.isLoginLess) {
    const next = member.consentMode === "accept_invites" ? "accept_by_default" : "accept_invites";
    return (
      <form method="post" action={`${base}/do/consent`} onSubmit={postForm}>
        <input type="hidden" name="mode" value={next} />
        <button type="submit" className={SMALL_BUTTON}>
          {next === "accept_by_default" ? t("Allow direct signup") : t("Ask me before each signup")}
        </button>
      </form>
    );
  }
  if (party.isLeader && !member.isLeader) {
    const invited = member.status === "invited";
    const label = invited ? t("Withdraw invitation") : t("Remove member");
    return (
      <button
        type="button"
        className="icon-btn"
        onClick={() =>
          ask({
            action: `${base}/members/${member.membershipId}/do/remove`,
            message: invited
              ? t("Withdraw the invitation for %(name)s?", { name: member.name })
              : t("Remove %(name)s from this party?", { name: member.name }),
            confirm: label,
          })
        }
      >
        <Icon icon={userMinusOutline} className="w-3.5 h-3.5" />
        <span className="sr-only">{label}</span>
      </button>
    );
  }
  return null;
}

/** Django's `user/user/party_detail.html`: the roster, its dialogs and the leader's tools. */
export default function PartyDetail({
  shell,
  sidebar,
  party,
  joinUrl,
  companion,
  listings,
  contacts,
  history,
  rootOrigin,
}: {
  shell: ShellProps;
  sidebar: ProfileSidebar;
  party: PartySummary;
  joinUrl: string | null;
  companion: FieldEcho | null;
  listings: PartyListing[];
  contacts: MemberContact[];
  history: PartyHistoryGroup[];
  rootOrigin: string;
}) {
  const { t } = translator(shell.locale);
  const contactOf = (userId: number) => contacts.find((known) => known.userId === userId)?.contact;
  // Django's `board/_contact.html`.
  const contactLine = ({ contact, address }: MemberContact["contact"]) =>
    contact === "discord"
      ? t("Discord: %(address)s", { address })
      : t("Email: %(address)s", { address });
  const confirm = useConfirm();
  const renameDialog = useUrlDialog("rename");
  const companionDialog = useUrlDialog("add-companion");
  const inviteDialog = useUrlDialog("invite");
  const base = `/crowd/profile/parties/${party.id}`;
  const title = party.name === "" ? t("Your party") : party.name;
  const companionError = companion?.error ?? null;
  return (
    <ProfileLayout
      shell={shell}
      sidebar={sidebar}
      title={title}
      closeUrl="/crowd/profile/parties/"
      height="full"
    >
      <div className="pb-6">
        <div className="flex items-start justify-between gap-3">
          <a
            href="/crowd/profile/parties/"
            className="inline-flex items-center gap-1 text-sm text-foreground-muted hover:text-foreground-secondary"
          >
            <Icon icon={arrowLeftOutline} className="w-3.5 h-3.5" />
            {t("All parties")}
          </a>
          <div className="flex gap-1 shrink-0">
            {party.isLeader ? (
              <>
                <a
                  href="?rename=1"
                  className="icon-btn"
                  title={t("Rename party")}
                  aria-controls="party-rename-modal"
                  aria-haspopup="dialog"
                  onClick={(event) => {
                    event.preventDefault();
                    renameDialog.open();
                  }}
                >
                  <Icon icon={pencilOutline} className="w-3.5 h-3.5" />
                  <span className="sr-only">{t("Rename party")}</span>
                </a>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() =>
                    confirm.ask({
                      action: `${base}/do/delete`,
                      message: t("Delete this party? Members keep their own accounts."),
                      confirm: t("Delete party"),
                    })
                  }
                >
                  <Icon icon={trashOutline} className="w-3.5 h-3.5" />
                  <span className="sr-only">{t("Delete party")}</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                className={SMALL_BUTTON}
                onClick={() =>
                  confirm.ask({
                    action: `${base}/do/leave`,
                    message: t("Leave this party?"),
                    confirm: t("Leave party"),
                  })
                }
              >
                {t("Leave party")}
              </button>
            )}
          </div>
        </div>
        <div className="mt-7 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0 mt-2 text-sm text-foreground-muted">
            {t("created %(created)s", { created: party.created })}
            {!party.isLeader && (
              <>
                <span className="mx-1.5" aria-hidden="true">
                  ·
                </span>
                {t("led by %(leader)s", { leader: party.leaderName })}
              </>
            )}
          </div>
          {party.isActiveMember && (
            <div className="flex flex-col gap-2 sm:flex-row">
              <a
                href="?add-companion=1"
                className="btn btn-secondary shrink-0"
                aria-controls="party-companion-modal"
                aria-haspopup="dialog"
                onClick={(event) => {
                  event.preventDefault();
                  companionDialog.open();
                }}
              >
                <Icon icon={userGroupOutline} className="w-4 h-4" />
                {t("Add companion")}
              </a>
              <a
                href="?invite=1"
                className="btn btn-primary shrink-0"
                aria-controls="party-invite-modal"
                aria-haspopup="dialog"
                onClick={(event) => {
                  event.preventDefault();
                  inviteDialog.open();
                }}
              >
                <Icon icon={userPlusOutline} className="w-4 h-4" />
                {t("Invite a member")}
              </a>
            </div>
          )}
        </div>
        <ul className="mt-7 flex flex-col">
          {party.members.map((member, index) => {
            const role = roleLine(party, member, t);
            const contact = contactOf(member.userId);
            return (
              <li
                key={member.membershipId}
                className={`flex items-center gap-3 py-2.5 ${index < party.members.length - 1 ? "border-b border-border" : ""}`}
              >
                <Avatar name={member.name} url={member.avatarUrl} size="size-9" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-foreground truncate" data-ph-mask="">
                    {member.name}
                  </p>
                  {contact !== undefined && (
                    <p className="break-words text-xs text-foreground-secondary" data-ph-mask="">
                      {contactLine(contact)}
                    </p>
                  )}
                  {role !== null && <p className="text-xs text-foreground-muted">{role}</p>}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <MemberActions party={party} member={member} t={t} ask={confirm.ask} />
                </div>
              </li>
            );
          })}
        </ul>
      </div>
      {party.isLeader && (
        <dialog
          ref={renameDialog.ref}
          id="party-rename-modal"
          className={DIALOG}
          aria-labelledby="party-rename-modal-title"
          onClose={renameDialog.onClose}
        >
          <form method="post" action={`${base}/do/rename`} onSubmit={postForm}>
            <div className="px-6 pt-5 pb-4">
              <h3 id="party-rename-modal-title" className="font-semibold text-foreground">
                {t("Rename party")}
              </h3>
              <div className="mt-4">
                <label
                  htmlFor={`rename_${party.id}_name`}
                  className="block text-sm font-medium text-foreground-secondary mb-1"
                >
                  {t("Party name")}
                </label>
                <input
                  id={`rename_${party.id}_name`}
                  name="name"
                  maxLength={255}
                  required
                  defaultValue={party.name}
                  className={INPUT}
                />
              </div>
            </div>
            <div className={FOOTER}>
              <button type="button" className="btn btn-secondary" onClick={renameDialog.close}>
                {t("Cancel")}
              </button>
              <button type="submit" className="btn btn-primary">
                {t("Save name")}
              </button>
            </div>
          </form>
        </dialog>
      )}
      {party.isActiveMember && (
        <>
          <dialog
            ref={companionDialog.ref}
            id="party-companion-modal"
            className={DIALOG}
            aria-labelledby="party-companion-modal-title"
            onClose={companionDialog.onClose}
          >
            <form
              method="post"
              action={`${base}/do/add-companion?add-companion=1`}
              onSubmit={postForm}
            >
              <div className="px-6 pt-5 pb-4">
                <h3 id="party-companion-modal-title" className="font-semibold text-foreground">
                  {t("Add companion")}
                </h3>
                <p className="mt-1 text-sm text-foreground-muted">
                  {t("Add one of your companions to this party by their display name.")}
                </p>
                <div className="mt-4">
                  <label
                    htmlFor={`companion_${party.id}_display_name`}
                    className="block text-sm font-medium text-foreground-secondary mb-1"
                  >
                    {t("Companion display name")}
                  </label>
                  <input
                    id={`companion_${party.id}_display_name`}
                    name="display_name"
                    maxLength={255}
                    required
                    defaultValue={companion?.value ?? ""}
                    aria-invalid={companionError !== null}
                    aria-describedby={`companion_${party.id}_display_name_helptext`}
                    className={INPUT}
                  />
                  {companionError !== null && (
                    <p className="mt-1 text-sm text-danger">{companionError}</p>
                  )}
                  <p
                    id={`companion_${party.id}_display_name_helptext`}
                    className="mt-1 text-xs text-foreground-muted"
                  >
                    {t("Enter one of your companions exactly as they are named.")}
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
          <dialog
            ref={inviteDialog.ref}
            id="party-invite-modal"
            className={DIALOG}
            aria-labelledby="party-invite-modal-title"
            onClose={inviteDialog.onClose}
          >
            <div className="px-6 pt-5 pb-4">
              <h3 id="party-invite-modal-title" className="font-semibold text-foreground">
                {t("Invite a member")}
              </h3>
              <form action={`${base}/do/invite`} method="post" className="mt-4" onSubmit={postForm}>
                <label
                  htmlFor={`invite_${party.id}_identifier`}
                  className="block text-sm font-medium text-foreground-secondary mb-1"
                >
                  {t("Email or Discord username")}
                </label>
                <input
                  id={`invite_${party.id}_identifier`}
                  name="identifier"
                  required
                  aria-describedby={`invite_${party.id}_identifier_helptext`}
                  className={INPUT}
                />
                <p
                  id={`invite_${party.id}_identifier_helptext`}
                  className="mt-1 text-xs text-foreground-muted"
                >
                  {t(
                    "Their account email, or the Discord username they signed up with. They need a Zagrajmy account.",
                  )}
                </p>
                <div className="mt-3 flex justify-end">
                  <button type="submit" className="btn btn-primary">
                    {t("Send invite")}
                  </button>
                </div>
              </form>
              {joinUrl !== null && (
                <>
                  <div className="my-5 flex items-center gap-3 text-xs text-foreground-muted">
                    <span className="h-px flex-1 bg-border" />
                    {t("or share a link")}
                    <span className="h-px flex-1 bg-border" />
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      data-ph-no-capture=""
                      readOnly
                      value={joinUrl}
                      className="w-full min-w-0 rounded-lg border border-border bg-bg-tertiary px-3 py-2 text-sm text-foreground-muted"
                    />
                    <CopyLinkButton
                      path={new URL(joinUrl).pathname}
                      label={t("Copy invite link")}
                      iconClassName="w-4 h-4"
                      className="shrink-0"
                    />
                  </div>
                  <p className="mt-2 text-xs text-foreground-muted">
                    {t("Anyone signed in who opens this link joins the party.")}
                  </p>
                  <button
                    type="button"
                    className="mt-2 text-xs font-medium text-foreground-muted hover:text-foreground-secondary hover:underline"
                    onClick={() => {
                      // NOTE: the confirmation is not a <dialog>, so it can't stack on
                      // this modal one; the invite dialog steps aside first.
                      inviteDialog.close();
                      confirm.ask({
                        action: `${base}/do/invite-link`,
                        message: t("Make a new link? The current one stops working."),
                        confirm: t("Regenerate link"),
                      });
                    }}
                  >
                    {t("Regenerate link")}
                  </button>
                </>
              )}
            </div>
            <div className="modal-footer flex justify-end border-t border-border px-6 py-3">
              <button type="button" className="btn btn-secondary" onClick={inviteDialog.close}>
                {t("Close")}
              </button>
            </div>
          </dialog>
        </>
      )}
      {listings.length > 0 && (
        <section className="border-t border-border py-6">
          <h2 className="font-semibold">{t("From the board")}</h2>
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            {listings.map((listing) => (
              <li key={listing.id}>
                <a
                  href={`${rootOrigin}/board/${listing.id}/`}
                  className="break-words text-foreground-secondary hover:underline"
                >
                  {listing.title}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="border-t border-border pt-6">
        <h2 className="font-semibold">{t("Sessions together")}</h2>
        {history.length > 0 ? (
          <div className="mt-4 flex flex-col gap-5">
            {history.map((group) => (
              <div key={group.eventSlug}>
                <h3 className="font-semibold text-sm mb-2">
                  <a href={`/event/${group.eventSlug}/`} className="hover:underline">
                    {group.eventName}
                  </a>
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {group.cards.map((session) => (
                    <Card
                      key={session.id}
                      session={session}
                      slug={group.eventSlug}
                      onOpen={ignoreOpen}
                      linkBase={`/event/${group.eventSlug}/`}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="mt-2 text-sm text-foreground-muted">
            {t("No sessions together yet — pick a session at an event and enroll as a party.")}
          </p>
        )}
      </section>
      {confirm.dialog}
    </ProfileLayout>
  );
}
