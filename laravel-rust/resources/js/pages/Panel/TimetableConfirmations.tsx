import { router } from "@inertiajs/react";
import { useState } from "react";

import type { ConfirmationDashboard as Dashboard } from "../../generated/ConfirmationDashboard";
import type { ConfirmationEmailGroup as EmailGroup } from "../../generated/ConfirmationEmailGroup";
import type { ConfirmationFacilitator as Facilitator } from "../../generated/ConfirmationFacilitator";
import type { ConfirmationTrackView as TrackView } from "../../generated/ConfirmationTrackView";
import type { TrackOption } from "../../generated/TrackOption";
import type { Translate } from "../../i18n";
import type { ShellProps } from "../../layouts/Shell";

import { CopyChip } from "../../components/CopyChip";
import { CsrfField } from "../../components/CsrfField";
import { Icon } from "../../components/Icon";
import {
  calendarOutline,
  clipboardDocumentOutline,
  clockOutline,
  exclamationTriangleOutline,
} from "../../components/icons";
import { StatusBadge } from "../../components/StatusBadge";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout, TabShell } from "../../layouts/Panel";
import { timetableTabs } from "../../timetable-tabs";

type Tr = Translate;

const th = "py-2 pr-4 font-medium text-foreground-secondary";
const button =
  "inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium";
const secondary = `${button} border border-border bg-bg-secondary hover:bg-bg-tertiary`;
const primary = `${button} bg-primary text-white hover:opacity-90`;

/** Django's `components/stat_card.html`. */
function Stat({
  value,
  of,
  suffix,
  label,
}: {
  value: number;
  of?: number;
  suffix?: string;
  label: string;
}) {
  return (
    <div className="card">
      <div className="card-body">
        <div className="text-2xl font-semibold tabular-nums">
          {value}
          {suffix}
          {of !== undefined && <span className="text-foreground-muted">/{of}</span>}
        </div>
        <div className="text-sm text-foreground-muted">{label}</div>
      </div>
    </div>
  );
}

/** Django's `parts/confirmation-progress-bar.html`. */
function Progress({ pct }: { pct: number }) {
  return (
    <div className="flex items-center gap-2">
      <div className="h-2 w-24 rounded-full bg-neutral-200 dark:bg-neutral-700">
        <div
          className={`h-2 rounded-full ${pct === 100 ? "bg-success" : "bg-primary"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="text-xs tabular-nums text-foreground-muted">{pct}%</span>
    </div>
  );
}

/** Django's `parts/confirmation-orphan-warning.html`. */
function OrphanWarning({ count, slug, tr }: { count: number; slug: string; tr: Tr }) {
  if (count === 0) return null;
  return (
    <div className="mt-6 flex items-start gap-2 rounded-xl border border-warning/40 bg-warning-bg p-3 text-sm text-warning-text">
      <Icon icon={exclamationTriangleOutline} className="mt-0.5 size-4 shrink-0" />
      <span>
        {tr.n(
          "%(count)s scheduled program item has no facilitator, so it cannot appear on any list here.",
          "%(count)s scheduled program items have no facilitator, so they cannot appear on any list here.",
          count,
        )}{" "}
        <a
          className="font-semibold underline underline-offset-2"
          href={`/panel/event/${slug}/timetable/`}
        >
          {tr.t("Open the schedule")}
        </a>
      </span>
    </div>
  );
}

function DashboardView({
  dashboard,
  base,
  slug,
  tr,
}: {
  dashboard: Dashboard;
  base: string;
  slug: string;
  tr: Tr;
}) {
  const { t } = tr;
  return (
    <>
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat
          value={dashboard.confirmedCount}
          of={dashboard.scheduledCount}
          label={t("program items with a confirmed schedule")}
        />
        <Stat value={dashboard.progressPct} suffix="%" label={t("confirmation progress")} />
        <Stat value={dashboard.claimedFacilitatorCount} label={t("facilitators taken on")} />
        <Stat
          value={dashboard.unclaimedFacilitatorCount}
          label={t("facilitators nobody handles")}
        />
      </div>
      <section className="mb-8">
        <h2 className="mb-3 text-base font-semibold">{t("By organizer")}</h2>
        {dashboard.organizers.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-border text-left">
                  <th className={th}>{t("Organizer")}</th>
                  <th className={th}>{t("Facilitators")}</th>
                  <th className={th}>{t("Schedule confirmed")}</th>
                  <th className="py-2 font-medium text-foreground-secondary">{t("Progress")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {dashboard.organizers.map((row) => (
                  <tr key={row.organizerId ?? 0} className="hover:bg-bg-tertiary">
                    <td className="py-2 pr-4">
                      {row.organizerId !== null ? (
                        <span className="font-medium">{row.organizerName}</span>
                      ) : (
                        <span className="text-warning-text">{t("Nobody yet")}</span>
                      )}
                    </td>
                    <td className="py-2 pr-4 tabular-nums">{row.facilitatorCount}</td>
                    <td className="py-2 pr-4 tabular-nums">
                      {row.confirmedCount}/{row.scheduledCount}
                    </td>
                    <td className="py-2">
                      <Progress pct={row.progressPct} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-foreground-muted">
            {t("No facilitators yet — they appear once proposals come in.")}
          </p>
        )}
      </section>
      <section>
        <h2 className="mb-3 text-base font-semibold">{t("By track")}</h2>
        {dashboard.tracks.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-border text-left">
                  <th className={th}>{t("Track")}</th>
                  <th className={th}>{t("Managed by")}</th>
                  <th className={th}>{t("Facilitators")}</th>
                  <th className={th}>{t("Schedule confirmed")}</th>
                  <th className="py-2 font-medium text-foreground-secondary">{t("Progress")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {dashboard.tracks.map((row) => (
                  <tr key={row.trackId} className="hover:bg-bg-tertiary">
                    <td className="py-2 pr-4">
                      <a
                        className="font-medium text-primary hover:underline"
                        href={`${base}?track=${row.trackId}`}
                      >
                        {row.trackName}
                      </a>
                    </td>
                    <td className="py-2 pr-4 text-foreground-muted">
                      {row.managerNames.length > 0 ? (
                        <span data-ph-mask>{row.managerNames.join(", ")}</span>
                      ) : (
                        <span className="text-xs text-warning-text">{t("Nobody yet")}</span>
                      )}
                    </td>
                    <td className="py-2 pr-4 tabular-nums">{row.facilitatorCount}</td>
                    <td className="py-2 pr-4 tabular-nums">
                      {row.confirmedCount}/{row.scheduledCount}
                    </td>
                    <td className="py-2">
                      <Progress pct={row.progressPct} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-foreground-muted">
            {t("No tracks yet — create one to split the program into blocks.")}
          </p>
        )}
      </section>
      <OrphanWarning count={dashboard.withoutFacilitatorCount} slug={slug} tr={tr} />
    </>
  );
}

/** The confirm round trip: Django swaps the card; here the page's props come back. */
function useConfirm(slug: string, facilitator: number, track: number, next: string) {
  return (fields: Record<string, string>) =>
    router.post(
      `/panel/event/${slug}/timetable/confirmations/do/confirm`,
      { facilitator_pk: String(facilitator), track_pk: String(track), next, ...fields },
      { preserveScroll: true, preserveState: true },
    );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  return (
    <button
      type="button"
      className={`${secondary} w-auto`}
      onClick={() => void navigator.clipboard.writeText(text)}
    >
      <Icon icon={clipboardDocumentOutline} className="size-4" />
      {label}
    </button>
  );
}

function Group({
  group,
  confirm,
  tr,
}: {
  group: EmailGroup;
  confirm: (fields: Record<string, string>) => void;
  tr: Tr;
}) {
  const { t, n } = tr;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2" data-ph-block>
        {group.contactEmail ? (
          <CopyChip text={group.contactEmail} />
        ) : (
          <span className="text-sm italic text-warning-text">{t("No contact address")}</span>
        )}
        {group.confirmableCount > 0 && (
          <span className="ml-auto flex items-center gap-2">
            <CopyButton text={group.copyText} label={t("Copy details")} />
            <button
              type="button"
              className={secondary}
              onClick={() =>
                confirm({ scope: "email", contact_email: group.contactEmail, confirmed: "true" })
              }
            >
              {n("Confirm this one", "Confirm these %(count)s", group.confirmableCount)}
            </button>
          </span>
        )}
      </div>
      {group.statusGroups.map((statusGroup) => (
        <div
          key={`${statusGroup.status}-${statusGroup.isScheduled}`}
          className="flex flex-col gap-1"
        >
          <div className="mt-1 flex items-center gap-2">
            <StatusBadge t={t} status={statusGroup.status} isScheduled={statusGroup.isScheduled} />
          </div>
          {statusGroup.sessions.map((session) => (
            <div
              key={session.id}
              className="flex items-start gap-2.5 rounded-xl px-2.5 py-2 hover:bg-bg-tertiary"
            >
              {session.isScheduled && (
                <input
                  // Left to the browser while the write is in flight; the answer remounts it.
                  key={String(session.isConfirmed)}
                  type="checkbox"
                  className="mt-0.5 size-4 accent-primary"
                  aria-label={t("Schedule confirmed")}
                  defaultChecked={session.isConfirmed}
                  onChange={(event) =>
                    confirm({
                      scope: "session",
                      session_pk: String(session.id),
                      ...(event.currentTarget.checked ? { confirmed: "true" } : {}),
                    })
                  }
                />
              )}
              <div className="min-w-0">
                <div className="font-medium">{session.title}</div>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-sm text-foreground-muted">
                  {session.categoryName && <span>{session.categoryName}</span>}
                  {session.isScheduled ? (
                    <>
                      <span className="opacity-50">·</span>
                      <span>{session.roomName}</span>
                      <span className="opacity-50">·</span>
                      <span className="tabular-nums">{session.when}</span>
                    </>
                  ) : (
                    <>
                      <span className="opacity-50">·</span>
                      <span className="italic">{t("no place in the schedule")}</span>
                    </>
                  )}
                  {session.coFacilitatorNames.length > 0 && (
                    <>
                      <span className="opacity-50">·</span>
                      <span className="text-foreground-secondary">
                        {t("with %(names)s", { names: session.coFacilitatorNames.join(", ") })}
                      </span>
                    </>
                  )}
                  {session.otherTrackNames.map((name) => (
                    <span
                      key={name}
                      className="inline-flex items-center rounded-full border border-border bg-bg-tertiary px-1.5 py-0.5 text-xs text-foreground-secondary"
                    >
                      {name}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** Django's `parts/confirmation-facilitator-card.html`: open until fully confirmed. */
function Card({
  facilitator,
  slug,
  track,
  next,
  tr,
}: {
  facilitator: Facilitator;
  slug: string;
  track: number;
  next: string;
  tr: Tr;
}) {
  const { t, n } = tr;
  const confirm = useConfirm(slug, facilitator.id, track, next);
  const done = facilitator.isFullyConfirmed;
  const action = (verb: string) =>
    `/panel/event/${slug}/facilitators/${facilitator.slug}/do/${verb}`;
  return (
    <details className={`card overflow-hidden ${done ? "bg-bg-tertiary" : ""}`} open={!done}>
      <summary className="flex cursor-pointer flex-wrap items-center gap-3 p-4">
        <span className="font-semibold">{facilitator.displayName}</span>
        <span
          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium tabular-nums ${done ? "bg-success-bg text-success-text" : "bg-bg-tertiary text-foreground-muted"}`}
        >
          {facilitator.confirmedCount}/{facilitator.scheduledCount}
        </span>
        <span className="ml-auto flex flex-wrap items-center gap-2 text-sm">
          {facilitator.organizerId !== null ? (
            <>
              <span className="text-foreground-secondary">
                {t("Handled by %(name)s", { name: facilitator.organizerName })}
              </span>
              <form method="post" action={action("unassign-organizer")}>
                <CsrfField />
                <input type="hidden" name="next" value={next} />
                <button type="submit" className={secondary}>
                  {t("Step down")}
                </button>
              </form>
            </>
          ) : (
            <>
              <span className="text-warning-text">{t("Nobody handles this facilitator")}</span>
              <form method="post" action={action("assign-organizer")}>
                <CsrfField />
                <input type="hidden" name="next" value={next} />
                <button type="submit" className={primary}>
                  {t("Take this on")}
                </button>
              </form>
            </>
          )}
          {facilitator.scheduledCount > 0 && !done && (
            <button
              type="button"
              className={secondary}
              onClick={() => confirm({ scope: "facilitator", confirmed: "true" })}
            >
              {t("Confirm everything")}
            </button>
          )}
        </span>
      </summary>
      <div className="flex flex-col gap-4 border-t border-border p-4">
        {facilitator.emailGroups.map((group) => (
          <Group key={group.contactEmail} group={group} confirm={confirm} tr={tr} />
        ))}
        {(facilitator.pendingCount > 0 || facilitator.unplacedCount > 0) && (
          <div className="flex flex-wrap gap-2">
            {facilitator.pendingCount > 0 && (
              <div className="flex items-center gap-2 rounded-xl bg-warning-bg px-2.5 py-2 text-sm text-warning-text">
                <Icon icon={clockOutline} className="size-4 shrink-0" />
                {n(
                  "%(count)s program item awaits a decision",
                  "%(count)s program items await a decision",
                  facilitator.pendingCount,
                )}
              </div>
            )}
            {facilitator.unplacedCount > 0 && (
              <div className="flex items-center gap-2 rounded-xl bg-bg-tertiary px-2.5 py-2 text-sm text-foreground-secondary">
                <Icon icon={calendarOutline} className="size-4 shrink-0" />
                {n(
                  "%(count)s accepted program item has no place in the schedule yet",
                  "%(count)s accepted program items have no place in the schedule yet",
                  facilitator.unplacedCount,
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </details>
  );
}

function BlockView({
  view,
  slug,
  track,
  next,
  tr,
}: {
  view: TrackView;
  slug: string;
  track: number;
  next: string;
  tr: Tr;
}) {
  const { t } = tr;
  return (
    <>
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Stat
          value={view.confirmedCount}
          of={view.scheduledCount}
          label={t("program items with a confirmed schedule in this track")}
        />
        <Stat value={view.facilitatorCount} label={t("facilitators in this track")} />
        <Stat value={view.unclaimedFacilitatorCount} label={t("facilitators nobody handles")} />
      </div>
      {view.facilitators.length > 0 ? (
        <div className="flex flex-col gap-3">
          {view.facilitators.map((facilitator) => (
            <Card
              // A card that changes its fold state remounts, as Django's swapped card does.
              key={`${facilitator.id}-${facilitator.isFullyConfirmed}`}
              facilitator={facilitator}
              slug={slug}
              track={track}
              next={next}
              tr={tr}
            />
          ))}
        </div>
      ) : (
        <div className="flex flex-col items-center gap-2.5 px-6 py-12 text-center">
          <Icon icon={calendarOutline} className="size-8 text-foreground-muted" />
          <h3 className="text-base font-semibold">{t("Nothing is scheduled in this track yet")}</h3>
          <p className="max-w-prose text-sm text-foreground-muted">
            {t("Confirmations show up here once you place this track's program items.")}
          </p>
          <a className={primary} href={`/panel/event/${slug}/timetable/`}>
            {t("Open the schedule")}
          </a>
        </div>
      )}
      <OrphanWarning count={view.withoutFacilitatorCount} slug={slug} tr={tr} />
    </>
  );
}

/** Django's `panel/timetable-confirmations.html`. */
export default function TimetableConfirmations({
  shell,
  chrome,
  tracks,
  track,
  dashboard,
  view,
  next,
}: {
  shell: ShellProps;
  chrome: Chrome;
  tracks: TrackOption[];
  track: number | null;
  dashboard: Dashboard | null;
  view: TrackView | null;
  next: string;
}) {
  const tr = translator(shell.locale);
  const { t } = tr;
  const slug = chrome.event.slug;
  const base = `/panel/event/${slug}/timetable/confirmations/`;
  const [picked, setPicked] = useState(track === null ? "" : String(track));
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="timetable"
      title={t("Confirmations")}
      subtitle={chrome.event.name}
    >
      <TabShell tabs={timetableTabs(t, slug, "confirmations")}>
        <div className="mb-5 flex flex-wrap items-center gap-3">
          {tracks.length > 0 && (
            <form method="get" action={base} className="flex items-center gap-2">
              <label htmlFor="confirmations-track" className="text-sm text-foreground-muted">
                {t("Track:")}
              </label>
              <select
                id="confirmations-track"
                name="track"
                className="h-9 rounded-lg border border-border bg-bg-secondary px-3 text-sm sm:w-56"
                value={picked}
                onChange={(event) => {
                  setPicked(event.currentTarget.value);
                  event.currentTarget.form?.requestSubmit();
                }}
              >
                <option value="">{t("All tracks")}</option>
                {tracks.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.managed ? "★ " : ""}
                    {option.name}
                  </option>
                ))}
              </select>
            </form>
          )}
        </div>
        {view !== null && track !== null ? (
          <BlockView view={view} slug={slug} track={track} next={next} tr={tr} />
        ) : (
          dashboard !== null && (
            <DashboardView dashboard={dashboard} base={base} slug={slug} tr={tr} />
          )
        )}
      </TabShell>
    </PanelLayout>
  );
}
