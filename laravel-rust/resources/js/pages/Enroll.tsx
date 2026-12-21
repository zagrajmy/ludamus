import { useCallback, useState } from "react";

import type { EnrollCard } from "../generated/EnrollCard";
import type { EnrollRow as Row } from "../generated/EnrollRow";
import type { ShadowbanWarning } from "../generated/ShadowbanWarning";

import { Avatar } from "../components/Avatar";
import { DecorativeBlobs } from "../components/event/DecorativeBlobs";
import { Icon } from "../components/Icon";
import { arrowLeftMini, clockMini, mapPinMini, usersMini } from "../components/icons";
import { translator } from "../i18n";
import { Shell, type ShellProps } from "../layouts/Shell";
import { Button } from "../tessera/Button";
import { Checkbox } from "../tessera/Checkbox";
import { HiddenInput } from "../tessera/Input";
import { Stepper } from "../tessera/Stepper";

type Props = {
  shell: ShellProps;
  parleyRoom: string;
  session: { id: number; title: string };
  event: { slug: string; name: string };
  seats: { enrolled: number; waiting: number; limit: number; left: number };
  rows: Row[];
  card: EnrollCard;
  // The party the form enrolls as ("none" for just the viewer), when the viewer has parties.
  party: string | null;
  // The guests the viewer brings; null when no open window takes people without an account.
  guests: number | null;
  maxGuests: number;
  // The people signed up here whom the viewer shadowbanned.
  shadowbanWarnings: ShadowbanWarning[];
};

type Hint = "seat" | "wait" | "leave" | null;

const DOT: Record<Row["badge"], string> = {
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  muted: "bg-foreground-muted",
};

const HINT_TONE: Record<Exclude<Hint, null>, string> = {
  seat: "text-success-text",
  wait: "text-warning-text",
  leave: "text-foreground-muted",
};

/**
 * Django's `enroll-preview.ts`: each newly ticked person is seated in row order against the
 * seats left (cancels in the same submit free theirs first), the rest join the waiting list.
 */
function project(rows: Row[], ticked: Record<number, boolean>, seatsLeft: number): Hint[] {
  let free = seatsLeft;
  for (const row of rows) {
    if (row.holding === "seat" && !ticked[row.userId]) {
      free += 1;
    }
  }
  return rows.map((row) => {
    if (row.holding !== "out") {
      return ticked[row.userId] ? null : "leave";
    }
    if (!ticked[row.userId] || row.disabled) {
      return null;
    }
    if (free > 0) {
      free -= 1;
      return "seat";
    }
    return "wait";
  });
}

/** The session's own card, as the event page's dialog shows it: cover, when and how full,
 * host and place, description, age. */
function SessionCard({
  title,
  seats,
  card,
  t,
}: {
  title: string;
  seats: Props["seats"];
  card: EnrollCard;
  t: (msgid: string) => string;
}) {
  return (
    <div className="card overflow-hidden">
      {card.coverUrl !== null && (
        <img
          src={card.coverUrl}
          alt=""
          width={640}
          height={360}
          className="mx-1 mt-1 h-40 w-[calc(100%-0.5rem)] rounded-xl object-cover"
        />
      )}
      <div className="card-body">
        <p className="text-xs font-medium uppercase tracking-wide text-foreground-muted mb-1.5">
          {t("Enrollment")}
        </p>
        <h1 className="text-2xl sm:text-3xl font-bold text-foreground text-balance">{title}</h1>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 mt-3 mb-6 text-sm text-foreground-secondary">
          {card.when !== null && (
            <span className="inline-flex items-center gap-1.5">
              <Icon icon={clockMini} className="size-4 shrink-0 opacity-80" />
              {/* NOTE: Django's `_session_when.html` leaves the day as bare text, its own flex item,
                  and only the times in tabular figures. */}
              {`${card.when.slice(0, card.when.lastIndexOf(" · "))} ·`}
              <span className="tabular-nums">
                {card.when.slice(card.when.lastIndexOf(" · ") + 3)}
              </span>
            </span>
          )}
          {seats.limit > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold tabular-nums ${seats.left === 0 ? "bg-coral-100 dark:bg-coral-900 text-coral-700 dark:text-coral-400" : "bg-teal-100 dark:bg-teal-900 text-teal-700 dark:text-teal-400"}`}
              >
                {seats.enrolled}/{seats.limit}
              </span>
              {seats.waiting > 0 && (
                <span className="px-2 py-0.5 rounded-full text-xs font-semibold tabular-nums bg-warning-light text-warning-text">
                  +{seats.waiting}
                </span>
              )}
            </span>
          )}
        </div>
        <div className="flex items-center gap-3 mb-6">
          {card.hasPresenter && (
            <span className="shrink-0">
              <Avatar name={card.host} url={card.hostAvatar} size="size-10" />
            </span>
          )}
          <div className="flex items-center gap-x-3 gap-y-0.5 flex-wrap min-w-0">
            <div className="font-medium text-foreground">{card.host}</div>
            {card.space !== "" && (
              <span className="flex items-center gap-1.5 text-sm min-w-0 text-foreground-muted">
                <Icon icon={mapPinMini} className="size-4 shrink-0 opacity-80" />
                <span className="truncate" title={card.space}>
                  {card.space}
                </span>
              </span>
            )}
          </div>
        </div>
        {card.descriptionHtml !== "" && (
          <div className={card.minAge > 0 ? "mb-6" : undefined}>
            <h3 className="font-semibold mb-2 text-foreground-secondary">
              {t("About this session")}
            </h3>
            <div
              className="prose prose-sm dark:prose-invert max-w-none text-foreground prose-p:text-foreground"
              // SAFETY: the handler renders this from the host's Markdown with raw HTML escaped.
              dangerouslySetInnerHTML={{ __html: card.descriptionHtml }}
            />
          </div>
        )}
        {card.minAge > 0 && (
          <div className="grid grid-cols-2 gap-3">
            <div className="bg-warm-100 dark:bg-neutral-800 rounded-xl p-4">
              <div className="text-sm mb-1 text-foreground-muted">{t("Minimum Age")}</div>
              <div className="font-medium text-foreground">
                {card.minAge}+ {t("years")}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** Django's `enroll_select.html`: who should be in this session, decided in one card. */
export default function Enroll({
  shell,
  session,
  event,
  seats,
  rows,
  card,
  party,
  guests,
  maxGuests,
  shadowbanWarnings,
  parleyRoom,
}: Props) {
  const { t } = translator(shell.locale);
  const [ticked, setTicked] = useState<Record<number, boolean>>(() =>
    Object.fromEntries(rows.map((row) => [row.userId, row.boxChecked])),
  );
  const hints = project(rows, ticked, seats.left);
  // Django's footer tally: added guests take seats after the people; removed ones free
  // theirs only for the next submit.
  const [guestsNow, setGuestsNow] = useState(guests ?? 0);
  const seated =
    hints.filter((hint) => hint === "seat").length + Math.max(0, guestsNow - (guests ?? 0));
  const waiting = hints.filter((hint) => hint === "wait").length;
  const readGuests = useCallback((value: string) => setGuestsNow(Number(value) || 0), []);
  const viewerHint = hints[rows.findIndex((row) => row.isViewer)];
  const hintText = {
    seat: t("Gets a seat"),
    wait: t("Joins the waiting list"),
    leave: t("Will leave the session"),
  };
  const cta =
    viewerHint === "seat"
      ? t("Join this session")
      : viewerHint === "wait"
        ? t("Join the waiting list")
        : t("Confirm");
  return (
    <Shell shell={shell} parleyRoom={parleyRoom}>
      <DecorativeBlobs />
      <div className="max-w-5xl mx-auto w-full">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-10 items-start">
          <SessionCard title={session.title} seats={seats} card={card} t={t} />
          <div id="enrollment">
            {shadowbanWarnings.length > 0 && (
              <div className="mb-6">
                <h2 className="font-semibold mb-3">
                  {t("Players you shadowbanned are already signed up here")}
                </h2>
                <ul className="flex flex-col gap-2">
                  {shadowbanWarnings.map((warning, index) => (
                    <li
                      key={`${index}-${warning.name}`}
                      className="flex flex-wrap items-center gap-2"
                    >
                      <Avatar name={warning.name} url={warning.url} flagged />
                      <span className="font-medium" data-ph-mask="">
                        {warning.name}
                      </span>
                      <span className="text-sm text-foreground-muted">
                        {t("shadowbanned on %(date)s").replace("%(date)s", warning.since)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <form method="post" action={`/event/${event.slug}/session/${session.id}/enrollment/`}>
              <HiddenInput name="enroll_mode" value="desired" />
              {party !== null && <HiddenInput name="party" value={party} />}
              <div className="rounded-2xl border border-border bg-bg-secondary overflow-hidden shadow-(--shadow-elevated)">
                <div className="px-4 pt-4 pb-3">
                  <h2 className="text-lg font-semibold">{t("Who should be in this session?")}</h2>
                </div>
                <ul className="divide-y divide-border border-t border-border">
                  {rows.map((row, index) => {
                    const hint = hints[index];
                    return (
                      <li key={row.userId}>
                        <label
                          className={`flex items-center gap-3 px-4 py-3 transition-colors ${row.disabled ? "opacity-60 cursor-not-allowed" : "cursor-pointer hover:bg-bg-tertiary"}`}
                        >
                          <Avatar name={row.name} url={row.avatar} size="size-10" />
                          <span className="min-w-0 flex-1">
                            <span
                              className="block font-medium truncate"
                              id={`enroll-name-${row.userId}`}
                              data-ph-mask=""
                            >
                              {row.isViewer ? `${t("You")} · ${row.name}` : row.name}
                            </span>
                            <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-0.5 text-xs text-foreground-secondary">
                              <span className="inline-flex items-center gap-1.5">
                                <span
                                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${DOT[row.badge]}`}
                                />
                                {row.badgeLabel}
                              </span>
                              {row.approvalNote && (
                                <span className="text-foreground-muted">{row.approvalNote}</span>
                              )}
                              {row.disabled && row.reason !== "" && (
                                <span className="text-foreground-muted">{row.reason}</span>
                              )}
                              <span
                                className={`font-medium ${hint ? HINT_TONE[hint] : ""}`}
                                hidden={hint === null}
                                aria-live="polite"
                              >
                                {hint ? hintText[hint] : ""}
                              </span>
                            </span>
                          </span>
                          <span id={`enroll-include-${row.userId}`} className="sr-only">
                            {t("Include")}
                          </span>
                          <Checkbox
                            name={`user_${row.userId}`}
                            value="include"
                            size="w-5 h-5"
                            aria-labelledby={`enroll-include-${row.userId} enroll-name-${row.userId}`}
                            checked={ticked[row.userId] ?? false}
                            disabled={row.disabled}
                            onChange={(change) =>
                              setTicked((current) => ({
                                ...current,
                                [row.userId]: change.target.checked,
                              }))
                            }
                          />
                        </label>
                      </li>
                    );
                  })}
                </ul>
                {guests !== null && (
                  <div className="border-t border-border px-4 py-3 flex items-center justify-between gap-3">
                    <label htmlFor="id_guests" className="min-w-0">
                      <span className="block text-sm font-medium">
                        {t("Guests without an account")}
                      </span>
                    </label>
                    <span className="shrink-0">
                      <Stepper
                        id="id_guests"
                        name="guests"
                        label={t("Guests without an account")}
                        initial={String(guests)}
                        max={maxGuests}
                        onValue={readGuests}
                      />
                    </span>
                  </div>
                )}
                <div className="border-t border-border px-4 py-3 flex items-center justify-between gap-3">
                  <a
                    href={`/event/${event.slug}/`}
                    className="inline-flex items-center gap-1.5 text-sm text-foreground-muted hover:text-foreground"
                  >
                    <Icon icon={arrowLeftMini} className="w-4 h-4" />
                    {t("Back to event")}
                  </a>
                  <span
                    data-enroll-tally=""
                    hidden={seated + waiting === 0}
                    aria-hidden="true"
                    className="inline-flex items-center gap-x-2.5 text-xs text-foreground-muted tabular-nums"
                  >
                    <span className="inline-flex items-center gap-1">
                      <Icon icon={usersMini} className="w-3.5 h-3.5" />
                      <span data-enroll-tally-seats="" className="font-medium">
                        {seated}
                      </span>
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Icon icon={clockMini} className="w-3.5 h-3.5" />
                      <span data-enroll-tally-wait="" className="font-medium">
                        {waiting}
                      </span>
                    </span>
                  </span>
                  <Button size="btn">{cta}</Button>
                </div>
              </div>
            </form>
            <p className="mt-3 text-center text-xs text-foreground-muted">
              <a
                href="/crowd/profile/parties/"
                className="underline underline-offset-2 hover:text-foreground"
              >
                {t("Manage companions in your profile settings")}
              </a>
            </p>
          </div>
        </div>
      </div>
    </Shell>
  );
}
