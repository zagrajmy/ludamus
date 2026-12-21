import { Link, router } from "@inertiajs/react";
import { type ReactNode, useState } from "react";

import type { FacilitatorLink } from "../../generated/FacilitatorLink";
import type { ProposalCards } from "../../generated/ProposalCards";
import type { ProposalChange } from "../../generated/ProposalChange";
import type { ProposalDetailData as Proposal } from "../../generated/ProposalDetailData";
import type { ProposalFieldAnswer } from "../../generated/ProposalFieldAnswer";
import type { ShellProps } from "../../layouts/Shell";

import { HeaderCrumbs } from "../../components/HeaderCrumbs";
import { Icon } from "../../components/Icon";
import { ellipsisVerticalOutline } from "../../components/icons";
import { StatusBadge } from "../../components/StatusBadge";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout, TabShell } from "../../layouts/Panel";
import { ActionDropdown, ActionDropdownItem } from "../../tessera/ActionDropdown";
import { Button } from "../../tessera/Button";
import { ConfirmDialog } from "../../tessera/Dialog";

type Props = {
  shell: ShellProps;
  chrome: Chrome;
  proposal: Proposal;
  facilitators: FacilitatorLink[];
  fieldValues: ProposalFieldAnswer[];
  cards: ProposalCards;
  back: string;
};

function Card({
  title,
  // NOTE: Django's Facilitators card sits its list further under the heading.
  spaced = false,
  children,
}: {
  title: string;
  spaced?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="card mb-6">
      <div className="card-body">
        <h3 className={`text-sm font-medium text-foreground-muted ${spaced ? "mb-4" : "mb-2"}`}>
          {title}
        </h3>
        {children}
      </div>
    </div>
  );
}

const CHANGE_TONE: Record<ProposalChange["action"], string> = {
  assign: "text-success-text",
  unassign: "text-danger-text",
  revert: "text-warning-text",
  other: "",
};

/** One line of the "Schedule changes" card: when, what, between which rooms, by whom. */
function ChangeLine({ change, label }: { change: ProposalChange; label: string }) {
  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="text-foreground-muted whitespace-nowrap">{change.at}</span>
      <span className={`${CHANGE_TONE[change.action]} font-medium`}>{label}</span>
      <span className="text-foreground-secondary">{change.spaces}</span>
      <span className="text-foreground-muted" data-ph-mask="">
        · {change.user}
      </span>
    </li>
  );
}

type Action = "pending" | "accept" | "hold" | "reject";

/** Django's `parts/proposal-actions.html`: the likely next status, the rest under More. */
function statusActions(status: string): { primary: Action | null; more: Action[] } {
  if (status === "pending") return { primary: "accept", more: ["hold", "reject"] };
  if (status === "on_hold") return { primary: "accept", more: ["pending", "reject"] };
  if (status === "rejected") return { primary: "pending", more: ["accept", "hold"] };
  return { primary: null, more: ["pending", "hold", "reject"] };
}

function Term({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-foreground-muted">{label}</dt>
      <dd className="text-foreground">{children}</dd>
    </div>
  );
}

/** Django's `panel/proposal-detail.html`. */
export default function ProposalDetail({
  shell,
  chrome,
  proposal,
  facilitators,
  fieldValues,
  cards,
  back,
}: Props) {
  const { t } = translator(shell.locale);
  const changeLabels: Record<ProposalChange["action"], string> = {
    assign: t("Assigned"),
    unassign: t("Removed"),
    revert: t("Reverted"),
    other: "",
  };
  const [confirming, setConfirming] = useState(false);
  const base = `/panel/event/${chrome.event.slug}`;
  const here = `${base}/proposals/${proposal.id}`;
  const remove = () => router.post(`${here}/do/delete`, { next: back });
  const tabs = [
    { key: "details", href: `${here}/`, label: t("Details"), active: true },
    { key: "history", href: `${here}/history/`, label: t("Change history"), active: false },
  ];
  const subtitle = <HeaderCrumbs event={chrome.event} back={back} backLabel={t("Proposals")} />;
  const labels: Record<Action, string> = {
    pending: t("Move to pending"),
    accept: t("Accept"),
    hold: t("Hold"),
    reject: t("Reject"),
  };
  const transition = (action: Action) =>
    router.post(`${here}/do/${action}`, { next: back }, { preserveScroll: true });
  const { primary, more } = statusActions(proposal.status);
  const actions = (
    <div className="flex flex-wrap items-center gap-2">
      <StatusBadge t={t} status={proposal.status} isScheduled={proposal.scheduled !== null} />
      <Button href={`${here}/edit/?next=${encodeURIComponent(back)}`} visit variant="secondary">
        {t("Edit")}
      </Button>
      {proposal.scheduled === null && (
        <>
          {primary !== null && (
            <Button type="button" onClick={() => transition(primary)}>
              {labels[primary]}
            </Button>
          )}
          <ActionDropdown
            key={proposal.status}
            id="proposal-actions-menu"
            hover={false}
            triggerVariant="secondary"
            trigger={
              <>
                <span className="btn-label">{t("More")}</span>
                <Icon icon={ellipsisVerticalOutline} className="w-4 h-4" />
              </>
            }
          >
            {more.map((action) => (
              <ActionDropdownItem key={action} onClick={() => transition(action)}>
                {labels[action]}
              </ActionDropdownItem>
            ))}
          </ActionDropdown>
        </>
      )}
    </div>
  );

  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="proposals"
      title={proposal.title}
      subtitle={subtitle}
      actions={actions}
    >
      <TabShell tabs={tabs}>
        <div className="mb-4 flex flex-wrap gap-x-4 gap-y-1 text-xs text-foreground-muted">
          <span>
            {`${t("Slug")}: `}
            <span className="font-mono select-all">{proposal.slug}</span>
          </span>
          <span>{`${t("Created")}: ${proposal.created}`}</span>
          <span>{`${t("Last modified")}: ${proposal.modified}`}</span>
        </div>
        {proposal.scheduled !== null && (
          <div className="card mb-6">
            <div className="card-body flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-foreground">{proposal.scheduled}</p>
              {cards.timetableDate !== null && (
                <Button
                  href={`${base}/timetable/?date=${cards.timetableDate}`}
                  visit
                  variant="secondary"
                  size="sm"
                >
                  {t("View on timetable")}
                </Button>
              )}
            </div>
          </div>
        )}
        {cards.imported !== null && (
          <div className="card mb-6">
            <div className="card-body flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-foreground-muted">{cards.imported.text}</p>
              <Button
                href={`${base}/${cards.imported.path}`}
                visit
                variant="secondary"
                size="btn"
                className="text-sm"
              >
                {t("View import log")}
              </Button>
            </div>
          </div>
        )}
        <Card title={t("Presenter")}>
          <p className="text-foreground">{proposal.host}</p>
          {proposal.presenter !== null && (
            <p className="text-foreground-muted text-sm mt-1" data-ph-mask="">
              {proposal.presenter}
            </p>
          )}
          {proposal.contactEmail !== "" && (
            <dl className="mt-3">
              <Term label={t("Contact Email")}>
                <a
                  href={`mailto:${proposal.contactEmail}`}
                  data-ph-block=""
                  className="text-primary hover:underline"
                >
                  {proposal.contactEmail}
                </a>
              </Term>
            </dl>
          )}
        </Card>
        {cards.coverUrl !== "" && (
          <div className="card mb-6 p-1">
            <img
              src={cards.coverUrl}
              alt={proposal.title}
              width={960}
              height={540}
              data-session-cover=""
              className="aspect-video w-full rounded-xl object-cover"
            />
          </div>
        )}
        {proposal.description !== "" && (
          <Card title={t("Description")}>
            <p className="text-foreground whitespace-pre-wrap">{proposal.description}</p>
          </Card>
        )}
        <Card title={t("Details")}>
          <dl className="grid grid-cols-2 gap-4">
            {proposal.category !== null && <Term label={t("Category")}>{proposal.category}</Term>}
            <Term label={t("Participants Limit")}>{proposal.participantsLimit}</Term>
            {proposal.duration !== "" && <Term label={t("Duration")}>{proposal.duration}</Term>}
            {proposal.minAge > 0 && <Term label={t("Minimum Age")}>{proposal.minAge}</Term>}
          </dl>
        </Card>
        {cards.tracks.length > 0 && (
          <Card title={t("Tracks")}>
            <div className="flex flex-wrap gap-2">
              {cards.tracks.map((track) => (
                <Link
                  key={track.slug}
                  href={`${base}/tracks/${track.slug}/edit/`}
                  className="inline-flex items-center rounded-full border border-border px-3 py-1 text-sm text-foreground hover:border-primary hover:text-primary"
                >
                  {track.name}
                </Link>
              ))}
            </div>
          </Card>
        )}
        {cards.availability.length > 0 && (
          <Card title={t("When the facilitator could host")}>
            <ul className="space-y-1">
              {cards.availability.map((offered) => (
                <li key={offered} className="text-foreground text-sm">
                  {offered}
                </li>
              ))}
            </ul>
          </Card>
        )}
        {fieldValues.length > 0 && (
          <Card title={t("Session Fields")}>
            <dl className="space-y-3">
              {fieldValues.map((answer) => (
                <div key={answer.name}>
                  <dt className="text-xs text-foreground-muted">{answer.name}</dt>
                  <dd className="text-foreground" data-ph-mask={answer.isPublic ? undefined : ""}>
                    {answer.value}
                  </dd>
                </div>
              ))}
            </dl>
          </Card>
        )}
        <Card title={t("Facilitators")} spaced>
          {facilitators.length > 0 ? (
            <ul className="space-y-1">
              {facilitators.map((facilitator) => (
                <li key={facilitator.slug} className="text-sm">
                  <Link
                    href={`${base}/facilitators/${facilitator.slug}/`}
                    className="text-primary hover:underline"
                  >
                    {facilitator.displayName}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-foreground-muted text-sm">{t("No facilitators assigned.")}</p>
          )}
        </Card>
        {cards.changes.length > 0 && (
          <div className="card mb-6">
            <div className="card-body">
              <h3 className="text-sm font-medium text-foreground-muted mb-4">
                {t("Schedule changes")}
              </h3>
              <ul className="space-y-2 text-sm">
                {cards.changes.map((change) => (
                  <ChangeLine key={change.id} change={change} label={changeLabels[change.action]} />
                ))}
              </ul>
            </div>
          </div>
        )}
        <section className="mt-8 flex flex-col gap-3 border-t border-border pt-6 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-sm font-medium text-foreground">{t("Delete proposal")}</h3>
            <p className="mt-1 text-sm text-foreground-muted">
              {t(
                "It will disappear from the event and timetable. You can restore it from the proposals list.",
              )}
            </p>
          </div>
          {/* Django's delete `<form>`: a block, so the flex column does not stretch the button. */}
          <div>
            <Button
              type="button"
              variant="danger"
              size="sm"
              fullWidthMobile={false}
              onClick={() => setConfirming(true)}
            >
              {t("Delete proposal")}
            </Button>
          </div>
        </section>
      </TabShell>
      <ConfirmDialog
        open={confirming}
        message={t(
          "Are you sure you want to delete this proposal? It will disappear from the event and timetable.",
        )}
        labels={{
          title: t("Please confirm"),
          cancel: t("Cancel"),
          confirm: t("Delete proposal"),
        }}
        onClose={() => setConfirming(false)}
        onConfirm={remove}
      />
    </PanelLayout>
  );
}
