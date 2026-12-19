import { router } from "@inertiajs/react";
import { useEffect, useId, useRef, useState } from "react";

import type { EncounterDetail } from "../generated/EncounterDetail";
import type { Translate } from "../i18n";

import { Avatar } from "../components/Avatar";
import { Icon } from "../components/Icon";
import {
  arrowDownTrayMini,
  calendarDaysMini,
  calendarMini,
  checkCircleMini,
  checkMini,
  clipboardDocumentSolid,
  mapPinMini,
  pencilSquareMini,
  puzzlePieceMini,
  qrCodeMini,
  shareMini,
  trashMini,
  usersMini,
} from "../components/icons";
import { translator } from "../i18n";
import { useConfirm } from "../layouts/Profile";
import { Shell, type ShellProps } from "../layouts/Shell";
import { DisclosureMenu } from "../tessera/ActionDropdown";
import { Pressable } from "../tessera/Button";
import { CopyChip } from "../tessera/Copy";

type T = Translate["t"];

const MENU_ITEM =
  "relative flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-foreground rounded-lg hover:bg-bg-tertiary";

/** Django's `tessera_copy` as a menu item: the confirmation floats above, the item keeps its size. */
function CopyItem({ text, label, t }: { text: string; label: string; t: T }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={MENU_ITEM}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1600);
        });
      }}
    >
      <Icon icon={clipboardDocumentSolid} className="h-4 w-4" />
      {label}
      <span
        role="status"
        aria-live="polite"
        data-show={copied ? "" : undefined}
        className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 -translate-x-1/2 whitespace-nowrap rounded-md bg-bg-secondary px-2 py-1 text-xs font-medium text-foreground shadow-(--shadow-card) ring-1 ring-border opacity-0 transition duration-150 data-[show]:opacity-100"
      >
        {copied ? t("Copied!") : ""}
      </span>
    </button>
  );
}

/** Django's `encounter/_organizer_actions.html`: the share menu with its QR dialog, edit and delete. */
function OrganizerShare({ encounter, t }: { encounter: EncounterDetail; t: T }) {
  const confirm = useConfirm();
  const qr = useRef<HTMLDialogElement>(null);
  return (
    <div className="card">
      <div className="card-body space-y-2">
        <DisclosureMenu
          id="encounter-share-menu"
          label={t("Share")}
          buttonClass="btn btn-secondary w-full"
          button={
            <>
              <Icon icon={shareMini} className="h-4 w-4" />
              {t("Share")}
            </>
          }
          surfaceClass="w-56 rounded-lg border border-border bg-bg-secondary p-1"
        >
          <CopyItem text={encounter.shareUrl} label={t("Copy link")} t={t} />
          <CopyItem text={encounter.shareInfo} label={t("Copy info")} t={t} />
          <button type="button" className={MENU_ITEM} onClick={() => qr.current?.showModal()}>
            <Icon icon={qrCodeMini} className="h-4 w-4" />
            {t("Show QR code")}
          </button>
        </DisclosureMenu>
        <dialog
          ref={qr}
          className="modal m-auto rounded-xl bg-white p-6 backdrop:bg-neutral-950/50"
          onClick={(event) => {
            if (event.target === event.currentTarget) event.currentTarget.close();
          }}
        >
          <img src={encounter.qrUrl} alt={t("QR Code")} className="size-64" />
        </dialog>
        <a href={encounter.editUrl} className="btn btn-secondary text-sm w-full text-center">
          <Icon icon={pencilSquareMini} className="h-4 w-4" />
          {t("Edit encounter")}
        </a>
        <form
          method="post"
          action={encounter.deleteUrl}
          onSubmit={(event) => {
            event.preventDefault();
            confirm.ask({
              action: encounter.deleteUrl,
              message: t("Are you sure you want to delete this encounter?"),
              confirm: t("Confirm"),
            });
          }}
        >
          <button type="submit" className="btn text-sm w-full text-danger hover:bg-danger-bg">
            <Icon icon={trashMini} className="h-4 w-4" />
            {t("Delete encounter")}
          </button>
        </form>
        {confirm.dialog}
      </div>
    </div>
  );
}

/** Django's organizer-only invitee list with each address's answer. */
function Invitees({ encounter, t }: { encounter: EncounterDetail; t: T }) {
  if (encounter.invitees.length === 0) return null;
  const label = { invited: t("No answer yet"), accepted: t("Going"), declined: t("Declined") };
  return (
    <section className="card" aria-labelledby="encounter-invited">
      <div className="card-body">
        <h3
          id="encounter-invited"
          className="text-xs text-foreground-secondary uppercase tracking-wide mb-3"
        >
          {t("Invited")} ({encounter.invitees.length})
        </h3>
        <ul className="space-y-2">
          {encounter.invitees.map((invitee) => (
            <li key={invitee.email} className="flex items-center justify-between gap-2 text-sm">
              <span className="text-foreground truncate" data-ph-block title={invitee.email}>
                {invitee.email}
              </span>{" "}
              <span className="text-xs text-foreground-secondary rounded-full bg-bg-tertiary px-2 py-0.5">
                {label[invitee.status]}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** Django's `encounter/_calendar_inline.html`: Google, Outlook or a file, behind one button. */
function CalendarMenu({
  encounter,
  t,
  onPick,
}: {
  encounter: EncounterDetail;
  t: T;
  onPick?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  // NOTE: a picked entry closes the menu, so it no longer covers the card below it.
  const close = () => {
    setOpen(false);
    if (onPick) window.setTimeout(onPick, SAVE_COLLAPSE_DELAY_MS);
  };
  const item =
    "flex items-center gap-2 px-3 py-2 text-sm text-foreground rounded-lg hover:bg-bg-tertiary";
  return (
    <div className="relative">
      <button
        type="button"
        className="btn btn-secondary w-full"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((shown) => !shown)}
      >
        <Icon icon={calendarMini} className="h-4 w-4" />
        {t("Add to calendar")}
      </button>
      <ul
        id={menuId}
        hidden={!open}
        className="absolute z-20 mt-1 w-full min-w-48 rounded-xl border border-border bg-bg-secondary p-1 shadow-lg"
      >
        <li>
          <a
            href={encounter.googleUrl}
            className={item}
            onClick={close}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Icon icon={calendarDaysMini} className="h-4 w-4" />
            Google Calendar
          </a>
        </li>
        <li>
          <a
            href={encounter.outlookUrl}
            className={item}
            onClick={close}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Icon icon={calendarDaysMini} className="h-4 w-4" />
            Outlook
          </a>
        </li>
        <li>
          <a href={encounter.icsUrl} className={item} onClick={close} download>
            <Icon icon={arrowDownTrayMini} className="h-4 w-4" />
            {t("Download .ics")}
          </a>
        </li>
      </ul>
    </div>
  );
}

/** Django's `encounter-detail.ts`: a picked calendar collapses the save prompt this much later. */
const SAVE_COLLAPSE_DELAY_MS = 300;
/** Django's `copy.ts` `FEEDBACK_MS`: how long "Copied!" stays up. */
const COPY_FEEDBACK_MS = 1500;

/**
 * Django's `encounter/_rsvp_copy_details.html`: the encounter's lines on the clipboard. `onDone`
 * runs when the "Copied!" bubble goes, so never after a failed copy.
 */
function CopyDetails({
  encounter,
  t,
  onDone,
}: {
  encounter: EncounterDetail;
  t: T;
  onDone?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <Pressable
      className="btn btn-secondary text-sm w-full"
      onClick={() => {
        void navigator.clipboard.writeText(encounter.shareInfo).then(() => {
          setCopied(true);
          window.setTimeout(() => {
            setCopied(false);
            onDone?.();
          }, COPY_FEEDBACK_MS);
        });
      }}
    >
      <Icon icon={clipboardDocumentSolid} className="h-5 w-5" />
      {t("Copy details")}
      <span
        role="status"
        aria-live="polite"
        data-show={copied ? "" : undefined}
        className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 -translate-x-1/2 whitespace-nowrap rounded-md bg-bg-secondary px-2 py-1 text-xs font-medium tracking-[0.01em] text-foreground shadow-(--shadow-card) ring-1 ring-border origin-bottom opacity-0 scale-90 translate-y-0.5 transition duration-150 ease-out data-[show]:opacity-100 data-[show]:scale-100 data-[show]:translate-y-0 data-[show]:duration-300 data-[show]:ease-spring-a-bit"
      >
        {copied ? t("Copied!") : ""}
      </span>
    </Pressable>
  );
}

const pad = (value: number) => String(value).padStart(2, "0");

const STARTED = -1;

/**
 * Django's countdown card (`encounter-detail.ts` `startCountdown`), checked each frame. The
 * state holds whole seconds, so a frame within the same second renders nothing.
 */
function Countdown({ startUtc, t }: { startUtc: string; t: T }) {
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    const start = new Date(startUtc).getTime();
    let frame = 0;
    const tick = () => {
      const diff = start - Date.now();
      setLeft(diff > 0 ? Math.floor(diff / 1000) : STARTED);
      if (diff > 0) frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [startUtc]);
  const units: [string, number | null][] =
    left === null
      ? [
          ["d", null],
          ["h", null],
          ["m", null],
          ["s", null],
        ]
      : [
          ["d", Math.floor(left / 86_400)],
          ["h", Math.floor((left % 86_400) / 3600)],
          ["m", Math.floor((left % 3600) / 60)],
          ["s", left % 60],
        ];
  return (
    <div className="card">
      <div className="card-body text-center py-4">
        <div className="text-xs text-foreground-secondary uppercase tracking-wide mb-2">
          {t("Time until encounter")}
        </div>
        {left === STARTED ? (
          <div className="text-center text-sm text-foreground-secondary">
            {t("The encounter has started!")}
          </div>
        ) : (
          <div className="grid grid-cols-4 gap-1">
            {units.map(([unit, value]) => (
              <div key={unit} className="flex flex-col items-center">
                <span className="text-xl font-bold text-foreground tabular-nums">
                  {value === null ? "--" : pad(value)}
                </span>
                <span className="text-xs uppercase tracking-wider text-foreground-secondary">
                  {unit}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Who the page speaks to, and the title: printed over the cover when the encounter has one. */
function Heading({ encounter, t }: { encounter: EncounterDetail; t: T }) {
  const covered = encounter.headerImageUrl !== null;
  const lead = (
    <p className={`text-sm italic ${covered ? "text-white/90" : "text-foreground-secondary"}`}>
      {encounter.standing === "creator" ? (
        t("Your encounter")
      ) : encounter.standing === "attendee" ? (
        t("You're attending this encounter")
      ) : (
        <>
          <span data-ph-mask>{encounter.creator.name}</span> {t("invites you to an encounter")}
        </>
      )}
    </p>
  );
  const title = (
    <h1 className={`text-2xl font-bold mt-1 ${covered ? "text-white" : "text-foreground"}`}>
      {encounter.title}
      {encounter.isPublic && (
        <>
          {" "}
          <span
            className={`align-middle text-xs uppercase tracking-wider font-semibold px-1.5 py-0.5 rounded-full ${covered ? "text-white/90 bg-white/20" : "text-foreground-muted bg-bg-tertiary"}`}
          >
            {t("Public")}
          </span>
        </>
      )}
    </h1>
  );
  if (encounter.headerImageUrl === null) {
    return (
      <div>
        {lead}
        {title}
      </div>
    );
  }
  return (
    <div className="relative aspect-[2/1] overflow-hidden rounded-t-2xl">
      <img
        src={encounter.headerImageUrl}
        alt={encounter.title}
        width={800}
        height={400}
        className="w-full h-full object-cover"
      />
      <div className="absolute inset-x-0 bottom-0 flex h-3/4 flex-col justify-end px-6 pb-6 scrim-t">
        {lead}
        {title}
      </div>
    </div>
  );
}

const post = (url: string) => router.post(url, {}, { preserveScroll: true });

/** Django's `encounter/_rsvp_inline.html`. */
function SignedUp({ encounter, t }: { encounter: EncounterDetail; t: T }) {
  const [saved, setSaved] = useState(false);
  const save = () => setSaved(true);
  return (
    <div className="card">
      <div className="card-body py-4">
        <div className="flex items-center justify-center gap-2 text-success">
          <Icon icon={checkCircleMini} className="h-5 w-5" />
          <span className="font-medium text-sm">{t("You're signed up!")}</span>
        </div>
        <div className="mt-3" hidden={saved}>
          <p className="text-xs text-foreground-secondary text-center mb-2">
            {t("Save the date so you don't forget:")}
          </p>
          <div className="grid grid-cols-2 gap-2">
            <CalendarMenu encounter={encounter} t={t} onPick={save} />
            <CopyDetails encounter={encounter} t={t} onDone={save} />
          </div>
        </div>
        <div className="mt-3" hidden={!saved}>
          <Pressable
            className="w-full text-xs text-success text-center flex items-center justify-center gap-1 hover:text-success-text transition-colors cursor-pointer underline decoration-dotted"
            onClick={() => setSaved(false)}
          >
            <Icon icon={checkMini} className="h-3.5 w-3.5" />
            {t("Saved")}
          </Pressable>
        </div>
        <div className="text-center mt-3 pt-3 border-t border-border">
          <button
            type="button"
            className="text-xs text-foreground-secondary hover:text-danger transition-colors"
            onClick={() => post(encounter.cancelUrl)}
          >
            {t("Cancel signup")}
          </button>
        </div>
      </div>
    </div>
  );
}

function Rsvp({ encounter, t }: { encounter: EncounterDetail; t: T }) {
  if (encounter.standing === "creator") return null;
  if (encounter.standing === "attendee") return <SignedUp encounter={encounter} t={t} />;
  if (encounter.isFull) {
    return (
      <div className="card">
        <div className="card-body text-center">
          <p className="text-sm font-medium text-danger">{t("No spots left")}</p>
        </div>
      </div>
    );
  }
  return (
    <div className="card">
      <div className="card-body p-5">
        {encounter.standing !== "guest" ? (
          <button
            type="button"
            className="btn btn-primary w-full"
            onClick={() => post(encounter.rsvpUrl)}
          >
            {t("Join")}
          </button>
        ) : (
          <div className="space-y-3">
            <a href={encounter.loginUrl} className="btn btn-primary w-full text-center">
              {t("Join with account")}
            </a>
            <p className="text-xs text-foreground-secondary text-center">
              {t("Don't want to log in? Save the date instead:")}
            </p>
            <div className="grid grid-cols-2 gap-2">
              <CalendarMenu encounter={encounter} t={t} />
              <CopyDetails encounter={encounter} t={t} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Fact({
  icon,
  label,
  children,
  tone = "bg-bg-tertiary",
}: {
  icon: typeof calendarMini;
  label: string;
  children: React.ReactNode;
  tone?: string;
}) {
  return (
    <div className={`flex items-center gap-2.5 p-3 rounded-lg ${tone}`}>
      <Icon icon={icon} className="h-5 w-5 text-primary" />
      <div>
        <div className="text-xs text-foreground-secondary uppercase tracking-wide">{label}</div>
        <div className="font-medium text-foreground">{children}</div>
      </div>
    </div>
  );
}

/** Django's `encounter/detail.html`. */
export default function Encounter({
  shell,
  encounter,
  parleyRoom,
}: {
  shell: ShellProps;
  encounter: EncounterDetail;
  parleyRoom: string;
}) {
  const { t } = translator(shell.locale);
  const spots =
    encounter.maxParticipants > 0
      ? encounter.isFull
        ? t("No spots left")
        : encounter.spotsRemaining === 1
          ? t("1 spot left")
          : `${encounter.spotsRemaining} ${t("spots left")}`
      : `${encounter.rsvpCount} ${t("attending")}`;
  const spotsTone = encounter.isFull
    ? "bg-danger-bg"
    : encounter.spotsRemaining === 1
      ? "bg-warning-bg"
      : "bg-bg-tertiary";
  const showCalendar = encounter.standing === "visitor" || encounter.standing === "creator";
  return (
    <Shell shell={shell} parleyRoom={parleyRoom} header={null}>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 max-w-5xl mx-auto">
        <div className="lg:col-span-2 card card-body flex flex-col gap-4">
          <Heading encounter={encounter} t={t} />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {encounter.game !== "" && (
              <Fact icon={puzzlePieceMini} label={t("Game")}>
                {encounter.game}
              </Fact>
            )}
            <Fact icon={calendarMini} label={t("When")}>
              <time dateTime={encounter.startIso}>{encounter.when}</time>
            </Fact>
            {encounter.place !== "" && (
              <Fact icon={mapPinMini} label={t("Where")}>
                {encounter.place}
              </Fact>
            )}
            <Fact icon={usersMini} label={t("Spots")} tone={spotsTone}>
              {spots}
            </Fact>
          </div>
          {encounter.descriptionHtml !== "" && (
            <>
              <hr className="border-border" />
              <div
                className="prose prose-sm dark:prose-invert max-w-none"
                dangerouslySetInnerHTML={{ __html: encounter.descriptionHtml }}
              />
            </>
          )}
        </div>
        <div className="space-y-4">
          {encounter.standing === "creator" && <OrganizerShare encounter={encounter} t={t} />}
          <Rsvp encounter={encounter} t={t} />
          {showCalendar && <CalendarMenu encounter={encounter} t={t} />}
          <section className="card" aria-labelledby="encounter-attending">
            <div className="card-body">
              <h3
                id="encounter-attending"
                className="text-xs text-foreground-secondary uppercase tracking-wide mb-3"
              >
                {t("Attending")} ({encounter.rsvpCount})
              </h3>
              {encounter.attendees.length > 0 ? (
                <ul className="space-y-2">
                  {encounter.attendees.map((attendee, at) => (
                    <li key={`${attendee.name}-${at}`} className="flex items-center gap-2 text-sm">
                      <Avatar name={attendee.name} url={attendee.avatar} size="size-6" />
                      <span className="text-foreground" data-ph-mask>
                        {attendee.name}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-foreground-secondary">
                  {encounter.standing === "creator"
                    ? t("No one has signed up yet. Share the encounter with friends!")
                    : t("No one has signed up yet. Be the first!")}
                </p>
              )}
            </div>
          </section>
          {encounter.standing === "creator" && <Invitees encounter={encounter} t={t} />}
          <div className="card">
            <div className="card-body">
              <h3 className="text-xs text-foreground-secondary uppercase tracking-wide mb-3">
                {t("Organized by")}
              </h3>
              <div className="flex items-center gap-3">
                <Avatar
                  name={encounter.creator.name}
                  url={encounter.creator.avatar}
                  size="size-10"
                />
                <div>
                  <div className="font-medium text-foreground" data-ph-mask>
                    {encounter.creator.name}
                  </div>
                  {encounter.creatorDiscord !== "" && (
                    <div className="mt-1">
                      <CopyChip text={`@${encounter.creatorDiscord}`} />
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
          <Countdown startUtc={encounter.startUtc} t={t} />
        </div>
      </div>
    </Shell>
  );
}
