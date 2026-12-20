import { Link } from "@inertiajs/react";

import type { FacilitatorDetail } from "../../generated/FacilitatorDetail";
import type { FacilitatorPersonalItem } from "../../generated/FacilitatorPersonalItem";
import type { FacilitatorSession as Session } from "../../generated/FacilitatorSession";
import type { ShellProps } from "../../layouts/Shell";

import { CsrfField } from "../../components/CsrfField";
import { GuildMarkImage } from "../../components/GuildAttach";
import { Icon } from "../../components/Icon";
import { arrowUturnLeftOutline, pencilSquareOutline } from "../../components/icons";
import { StatusBadge } from "../../components/StatusBadge";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout, TabShell } from "../../layouts/Panel";

export type { FacilitatorDetail };

function Term({
  label,
  children,
  hint,
}: {
  label: string;
  children: React.ReactNode;
  hint?: string;
}) {
  return (
    <div>
      <dt className="text-xs text-foreground-muted">{label}</dt>
      <dd className="text-foreground">{children}</dd>
      {hint && <p className="mt-1 text-xs text-foreground-muted">{hint}</p>}
    </div>
  );
}

const none = <span className="text-foreground-muted">—</span>;

export default function FacilitatorDetailPage({
  shell,
  chrome,
  facilitator,
  sessions,
  personal,
}: {
  shell: ShellProps;
  chrome: Chrome;
  facilitator: FacilitatorDetail;
  sessions: Session[];
  personal: FacilitatorPersonalItem[];
}) {
  const { t } = translator(shell.locale);
  const base = `/panel/event/${chrome.event.slug}/facilitators`;
  const here = `${base}/${facilitator.slug}`;
  const edit = (
    <Link href={`${here}/edit/`} className="btn btn-primary">
      <Icon icon={pencilSquareOutline} className="w-4 h-4" />
      <span className="btn-label">{t("Edit")}</span>
    </Link>
  );
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="facilitators"
      title={facilitator.displayName}
      subtitle={
        <Link href={`${base}/`} className="hover:text-foreground">
          {t("Facilitators")}
        </Link>
      }
      actions={facilitator.isDeleted ? undefined : edit}
    >
      <TabShell
        tabs={[
          { key: "details", href: `${here}/`, label: t("Details"), active: true },
          { key: "history", href: `${here}/history/`, label: t("Change history"), active: false },
        ]}
      >
        {facilitator.isDeleted && (
          <div className="mb-6 flex flex-wrap items-center gap-3 rounded-2xl border border-danger/30 bg-danger/5 p-4 text-sm">
            <span className="text-danger">
              {t("This facilitator is deleted — they show up nowhere in the program.")}
            </span>
            {/* NOTE: a native POST, as Django's form is: the restore is a page load, so a
                navigation right after the click cannot cancel it. */}
            <form method="post" action={`${here}/do/restore`}>
              <CsrfField />
              <button type="submit" className="btn btn-secondary px-4 py-2 text-sm">
                <Icon icon={arrowUturnLeftOutline} className="w-4 h-4" />
                <span className="btn-label">{t("Restore")}</span>
              </button>
            </form>
          </div>
        )}
        <div className="card mb-6">
          <div className="card-body">
            <h3 className="text-sm font-medium text-foreground-muted mb-4">
              {t("Facilitator Details")}
            </h3>
            <dl className="space-y-3">
              <Term
                label={t("Display Name")}
                hint={t(
                  "Cached name from the submission wizard. The canonical byline is the proposal's presenter name.",
                )}
              >
                {facilitator.displayName}
              </Term>
              <Term label={t("Accreditation type")}>{facilitator.accreditation}</Term>
              {facilitator.isCollective && (
                <Term
                  label={t("Runs program points in parallel")}
                  hint={t(
                    "The timetable does not report overlapping program points of this facilitator as a clash.",
                  )}
                >
                  {t("Yes")}
                </Term>
              )}
              <Term label={t("Linked User")}>{facilitator.linkedUser ?? none}</Term>
              <Term label={t("Guild")}>
                {facilitator.guild ? (
                  <a
                    href={`/multiverse/panel/guilds/${facilitator.guild.id}/edit/`}
                    className="inline-flex items-center gap-1.5 text-primary hover:text-primary/80"
                  >
                    <GuildMarkImage guild={facilitator.guild} size="size-5" t={t} />
                    {facilitator.guild.name}
                  </a>
                ) : (
                  none
                )}
              </Term>
              <Term
                label={t("Organizer")}
                hint={t(
                  "The organizer handling this facilitator. Take them on from the facilitator list.",
                )}
              >
                {facilitator.organizer ?? none}
              </Term>
              <div>
                <dt className="text-xs text-foreground-muted">{t("Slug")}</dt>
                <dd className="font-mono text-sm text-foreground-muted select-all">
                  {facilitator.slug}
                </dd>
              </div>
              {facilitator.internalComment && (
                <Term label={t("Internal comment")} hint={t("Visible to organizers only.")}>
                  <span className="whitespace-pre-line break-words">
                    {facilitator.internalComment}
                  </span>
                </Term>
              )}
            </dl>
          </div>
        </div>
        <div className="card mb-6">
          <div className="card-body">
            <h3 className="text-sm font-medium text-foreground-muted mb-4">{t("Sessions")}</h3>
            {sessions.length > 0 ? (
              <ul className="space-y-2">
                {sessions.map((session) => (
                  <li key={session.id} className="flex items-center justify-between gap-3 text-sm">
                    <a
                      href={`/panel/event/${chrome.event.slug}/proposals/${session.id}/`}
                      className="text-primary hover:underline truncate"
                      title={session.title}
                    >
                      {session.title}
                    </a>
                    <span className="flex items-center gap-2 shrink-0">
                      {session.isDeleted && (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-danger-bg text-danger-text">
                          {t("Deleted")}
                        </span>
                      )}
                      <StatusBadge
                        t={t}
                        status={session.status}
                        isScheduled={session.isScheduled}
                      />
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-foreground-muted">{t("No sessions attached.")}</p>
            )}
          </div>
        </div>
        {personal.length > 0 && (
          <div className="card mb-6">
            <div className="card-body">
              <h3 className="text-sm font-medium text-foreground-muted mb-4">
                {t("Personal Information")}
              </h3>
              {personal.some((item) => item.value !== "") ? (
                <dl className="space-y-3">
                  {personal.map((item) => (
                    <div key={item.name}>
                      <dt className="text-xs text-foreground-muted">{item.name}</dt>
                      <dd className="text-foreground">
                        {item.value === "" ? (
                          <span className="text-foreground-muted">—</span>
                        ) : (
                          item.value
                        )}
                      </dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p className="text-sm text-foreground-muted">
                  {t("No personal information provided.")}
                  {!facilitator.isDeleted && (
                    <a
                      href={`/panel/event/${chrome.event.slug}/facilitators/${facilitator.slug}/edit/`}
                      className="text-primary hover:underline ml-1"
                    >
                      {t("Edit")}
                    </a>
                  )}
                </p>
              )}
            </div>
          </div>
        )}
      </TabShell>
    </PanelLayout>
  );
}
