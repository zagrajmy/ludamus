import { Form, router } from "@inertiajs/react";
import { useState } from "react";

import type { OpenInvitation } from "../../generated/OpenInvitation";
import type { TeamMember } from "../../generated/TeamMember";
import type { TeamRole } from "../../generated/TeamRole";
import type { Translate } from "../../i18n";
import type { ShellProps } from "../../layouts/Shell";

import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Icon } from "../../components/Icon";
import { clipboardDocumentOutline, linkOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { PanelLayout, type SphereChrome } from "../../layouts/Panel";

const BASE = "/multiverse/panel/team";

/** Django's `ROLE_COPY`: one wording per role on every page that shows it. */
export function roleCopy(t: Translate["t"], role: TeamRole) {
  return role === "manager"
    ? {
        label: t("Manager"),
        choice: t("Manager: runs the panel and everything in it"),
        duty: t(
          "Managers run the sphere's panel: events, programme, settings and the team itself.",
        ),
      }
    : {
        label: t("Comms"),
        choice: t("Comms: sees the whole panel, changes only the Errata checklist"),
        duty: t(
          "Comms people see the sphere's panel and tick off schedule changes on the Errata page once they've announced them. They change nothing else.",
        ),
      };
}

const ROLES: TeamRole[] = ["manager", "comms"];
const pill =
  "shrink-0 rounded-full bg-bg-tertiary px-2.5 py-1 text-xs font-medium text-foreground-secondary";

type Pending = { kind: "reissue" | "revoke"; id: number };

function Invitation({
  invitation,
  t,
  ask,
}: {
  invitation: OpenInvitation;
  t: Translate["t"];
  ask: (pending: Pending) => void;
}) {
  const label = invitation.note || roleCopy(t, invitation.role).label;
  return (
    <li
      className={`rounded-lg border border-border p-3 ${invitation.link ? "ring-2 ring-primary" : ""}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        {invitation.note && (
          <p className="text-sm font-medium text-foreground min-w-0 truncate">{invitation.note}</p>
        )}
        <span className={pill}>{roleCopy(t, invitation.role).label}</span>
      </div>
      {invitation.link && (
        <>
          <div className="mt-2 flex items-center gap-2">
            <input
              type="text"
              readOnly
              aria-label={t("Invitation link for %(label)s", { label })}
              value={invitation.link}
              className="w-full min-w-0 rounded-lg border border-border bg-bg-tertiary px-3 py-2 text-sm text-foreground-muted"
            />
            <button
              type="button"
              // oxlint-disable-next-line jsx-a11y/no-autofocus -- Django's template focuses it: the one thing to do next.
              autoFocus
              className="icon-btn relative shrink-0"
              title={t("Copy the invitation link for %(label)s", { label })}
              onClick={() => void navigator.clipboard?.writeText(invitation.link ?? "")}
            >
              <Icon icon={clipboardDocumentOutline} className="w-4 h-4" />
              <span className="sr-only">
                {t("Copy the invitation link for %(label)s", { label })}
              </span>
            </button>
          </div>
          <p className="mt-2 text-xs font-medium text-foreground-secondary">
            {t("Copy it now: it won't be shown again.")}
          </p>
        </>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-foreground-muted">
        <span>{t("Expires in %(expires)s", { expires: invitation.expiresIn })}</span>
        {invitation.invitedBy && (
          <span>{t("Created by %(name)s", { name: invitation.invitedBy })}</span>
        )}
        <div className="ml-auto flex items-center gap-x-3">
          {!invitation.link && (
            <button
              type="button"
              className="text-foreground-secondary hover:text-foreground font-medium"
              aria-label={t("Get a new link for %(label)s", { label })}
              onClick={() => ask({ kind: "reissue", id: invitation.id })}
            >
              {t("New link")}
            </button>
          )}
          <button
            type="button"
            className="text-danger hover:text-danger/80 font-medium"
            aria-label={t("Withdraw the invitation for %(label)s", { label })}
            onClick={() => ask({ kind: "revoke", id: invitation.id })}
          >
            {t("Withdraw")}
          </button>
        </div>
      </div>
    </li>
  );
}

/** Django's `sphere/panel/team.html`. */
export default function Team({
  shell,
  chrome,
  members,
  invitations,
  canInvite,
  viewerId,
}: {
  shell: ShellProps;
  chrome: SphereChrome;
  members: TeamMember[];
  invitations: OpenInvitation[];
  canInvite: boolean;
  viewerId: number | null;
}) {
  const { t } = translator(shell.locale);
  const [pending, setPending] = useState<Pending | null>(null);
  const confirm = () => {
    if (pending === null) return;
    router.post(`${BASE}/invitations/${pending.id}/do/${pending.kind}`);
  };
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="team"
      title={t("Team")}
      subtitle={shell.sphereName}
    >
      <div
        className={`panel-bleed grid grid-cols-1 gap-6 items-start ${canInvite ? "lg:grid-cols-2" : "max-w-2xl"}`}
      >
        <section className="card p-6" aria-labelledby="team-members-heading">
          <h2 id="team-members-heading" className="text-lg font-semibold text-foreground mb-4">
            {t("Members")}
          </h2>
          {members.length > 0 ? (
            <ul className="divide-y divide-border">
              {members.map((member) => (
                <li key={member.userId} className="flex items-center justify-between gap-4 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground truncate">
                      {member.name || member.email}
                      {member.userId === viewerId && (
                        <span className="font-normal text-foreground-muted"> {t("(you)")}</span>
                      )}
                    </p>
                    {member.name && member.email && (
                      <p className="text-sm text-foreground-muted truncate">{member.email}</p>
                    )}
                  </div>
                  <span className={pill}>{roleCopy(t, member.role).label}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-foreground-muted">
              {t("Nobody is on this sphere's team yet.")}
            </p>
          )}
        </section>
        {canInvite && (
          <section
            className="card p-6 order-first lg:order-none"
            aria-labelledby="team-invite-heading"
          >
            <h2 id="team-invite-heading" className="text-lg font-semibold text-foreground mb-1">
              {t("Invite someone")}
            </h2>
            <p className="text-sm text-foreground-muted mb-4">
              {t(
                "Each link works once, until it expires. Whoever opens it while signed in can join with the role you pick.",
              )}
            </p>
            <Form action={`${BASE}/do/invite`} method="post" resetOnSuccess>
              <fieldset className="mb-4">
                <legend className="block text-sm font-medium text-foreground-secondary mb-2">
                  {t("Role")}
                </legend>
                <div className="mt-2 space-y-1">
                  {ROLES.map((role) => (
                    <label key={role} className="flex items-center cursor-pointer">
                      <input
                        type="radio"
                        name="role"
                        value={role}
                        defaultChecked={role === "manager"}
                        className="w-4 h-4 rounded border border-border accent-primary focus:ring-1 focus:ring-offset-0"
                      />
                      <span className="ml-2 text-sm text-foreground">
                        {roleCopy(t, role).choice}
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <label
                htmlFor="id_note"
                className="block text-sm font-medium text-foreground-secondary mb-1"
              >
                {t("Who is it for?")}
              </label>
              <input
                id="id_note"
                name="note"
                type="text"
                maxLength={100}
                aria-describedby="id_note_help"
                placeholder={t("e.g. Kasia, programme")}
                className="w-full border border-border rounded-lg px-4 py-2 bg-bg-secondary"
              />
              <p id="id_note_help" className="mt-1 text-xs text-foreground-muted">
                {t("Only you and other managers see this.")}
              </p>
              <div className="mt-4">
                <button type="submit" className="btn btn-primary px-4 py-2 text-sm">
                  <Icon icon={linkOutline} className="w-4 h-4" />
                  {t("Create invitation link")}
                </button>
              </div>
            </Form>
            <h3 className="text-base font-semibold text-foreground mt-8 mb-1">
              {t("Open invitations")}
            </h3>
            {invitations.length > 0 ? (
              <>
                <p className="text-xs text-foreground-muted mb-3">
                  {t(
                    "A link is shown once, right after it's created. Lost one? Get a new link for the same person.",
                  )}
                </p>
                <ul className="space-y-4">
                  {invitations.map((invitation) => (
                    <Invitation
                      key={invitation.id}
                      invitation={invitation}
                      t={t}
                      ask={setPending}
                    />
                  ))}
                </ul>
              </>
            ) : (
              <p className="text-sm text-foreground-muted">{t("No open invitations.")}</p>
            )}
          </section>
        )}
      </div>
      <ConfirmDialog
        open={pending !== null}
        message={
          pending?.kind === "reissue"
            ? t("Get a new link? The current one stops working right away.")
            : t("Withdraw this invitation? The link stops working right away.")
        }
        labels={{
          title: t("Please confirm"),
          cancel: t("Cancel"),
          confirm: pending?.kind === "reissue" ? t("Get a new link") : t("Withdraw invitation"),
        }}
        onClose={() => setPending(null)}
        onConfirm={confirm}
      />
    </PanelLayout>
  );
}
