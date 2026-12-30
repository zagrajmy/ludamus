import { router } from "@inertiajs/react";
import { useEffect, useId, useState } from "react";

import type { EncounterDetail } from "../generated/EncounterDetail";
import type { Translate } from "../i18n";

import { Avatar } from "../components/Avatar";
import { Icon } from "../components/Icon";
import {
  arrowDownTrayMini,
  calendarDaysMini,
  calendarMini,
  calendarOutline,
  checkCircleOutline,
  checkMini,
  clipboardDocumentSolid,
  clockMini,
  mapPinOutline,
  pencilSquareMini,
  puzzlePieceOutline,
  qrCodeMini,
  shareMini,
  trashMini,
  usersOutline,
  xMarkMini,
} from "../components/icons";
import { translator, useT } from "../i18n";
import { useConfirm } from "../layouts/Profile";
import { Shell, type ShellProps } from "../layouts/Shell";
import { ActionDropdown, ActionDropdownItem } from "../tessera/ActionDropdown";
import { Button, Pressable, TextAction } from "../tessera/Button";
import { Copy } from "../tessera/Copy";
import { Dialog } from "../tessera/Dialog";

type T = Translate["t"];

function OrganizerShare({
  encounter,
  t,
  onQr,
}: {
  encounter: EncounterDetail;
  t: T;
  onQr: () => void;
}) {
  const confirm = useConfirm();
  const menuId = useId();
  return (
    <div className="card">
      <div className="card-body space-y-2">
        <ActionDropdown
          id={menuId}
          hover={false}
          align="start"
          triggerVariant="secondary"
          triggerClassName="w-full"
          trigger={
            <>
              <Icon icon={shareMini} className="h-4 w-4" />
              {t("Share")}
            </>
          }
        >
          <Copy text={encounter.shareUrl} variant="menu-item">
            <Icon icon={clipboardDocumentSolid} className="h-4 w-4 inline" />
            {t("Copy link")}
          </Copy>
          <Copy text={encounter.shareInfo} variant="menu-item">
            <Icon icon={clipboardDocumentSolid} className="h-4 w-4 inline" />
            {t("Copy info")}
          </Copy>
          <ActionDropdownItem icon={qrCodeMini} onClick={onQr}>
            {t("Show QR code")}
          </ActionDropdownItem>
        </ActionDropdown>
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
          <Button variant="danger-quiet" size="btn-sm" icon={trashMini} className="w-full">
            {t("Delete encounter")}
          </Button>
        </form>
      </div>
      {confirm.dialog}
    </div>
  );
}

function Invitees({ encounter, t }: { encounter: EncounterDetail; t: T }) {
  const { tc } = useT();
  if (encounter.invitees.length === 0) return null;
  const answer = {
    invited: { label: t("No answer yet"), icon: clockMini },
    accepted: { label: t("Going"), icon: checkMini },
    declined: { label: t("Declined"), icon: xMarkMini },
  };
  return (
    <section className="card" aria-labelledby="encounter-invited">
      <div className="card-body">
        <h3
          id="encounter-invited"
          className="text-xs text-foreground-secondary uppercase tracking-wide mb-3"
        >
          {`${tc("invitee list heading", "Invited")} (${encounter.invitees.length})`}
        </h3>
        <ul className="space-y-2">
          {encounter.invitees.map((invitee) => (
            <li key={invitee.email} className="flex items-center justify-between gap-2 text-sm">
              <span className="text-foreground truncate" data-ph-block title={invitee.email}>
                {invitee.email}
              </span>{" "}
              <span
                className="inline-flex min-w-0 items-center gap-1 rounded-2xl font-medium max-w-[200px] bg-warm-200/80 dark:bg-neutral-700 text-warm-700 dark:text-neutral-300 text-xs px-2 py-0.5"
                title={answer[invitee.status].label}
              >
                <Icon icon={answer[invitee.status].icon} className="size-3.5 shrink-0 opacity-80" />
                <span className="truncate">{answer[invitee.status].label}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function CalendarMenu({
  encounter,
  t,
  onPick,
}: {
  encounter: EncounterDetail;
  t: T;
  onPick?: () => void;
}) {
  const menuId = useId();
  const picked = onPick && (() => window.setTimeout(onPick, SAVE_COLLAPSE_DELAY_MS));
  return (
    <ActionDropdown
      id={menuId}
      hover={false}
      align="start"
      triggerVariant="secondary"
      triggerClassName="w-full"
      trigger={
        <>
          <Icon icon={calendarMini} className="h-4 w-4" />
          {t("Add to calendar")}
        </>
      }
    >
      <ActionDropdownItem
        href={encounter.googleUrl}
        icon={calendarDaysMini}
        external
        onClick={picked}
      >
        Google Calendar
      </ActionDropdownItem>
      <ActionDropdownItem
        href={encounter.outlookUrl}
        icon={calendarDaysMini}
        external
        onClick={picked}
      >
        Outlook
      </ActionDropdownItem>
      <ActionDropdownItem href={encounter.icsUrl} icon={arrowDownTrayMini} onClick={picked}>
        {t("Download .ics")}
      </ActionDropdownItem>
    </ActionDropdown>
  );
}

const SAVE_COLLAPSE_DELAY_MS = 300;

function CopyDetails({
  encounter,
  t,
  onDone,
}: {
  encounter: EncounterDetail;
  t: T;
  onDone?: () => void;
}) {
  return (
    <Copy text={encounter.shareInfo} onDone={onDone}>
      <Icon icon={clipboardDocumentSolid} className="h-5 w-5" />
      {t("Copy details")}
    </Copy>
  );
}

const pad = (value: number) => String(value).padStart(2, "0");

const STARTED = -1;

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
          <span data-ph-public>{encounter.creator.name}</span> {t("invites you to an encounter")}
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

function SignedUp({ encounter, t }: { encounter: EncounterDetail; t: T }) {
  const [saved, setSaved] = useState(false);
  const save = () => setSaved(true);
  return (
    <div className="card">
      <div className="card-body py-4">
        <div className="flex items-center justify-center gap-2 text-success">
          <Icon icon={checkCircleOutline} className="h-5 w-5" />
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
          <TextAction tone="muted-danger" size="xs" onClick={() => post(encounter.cancelUrl)}>
            {t("Cancel signup")}
          </TextAction>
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
          <Button
            type="button"
            size="btn"
            className="w-full"
            onClick={() => post(encounter.rsvpUrl)}
          >
            {t("Join")}
          </Button>
        ) : (
          <div className="space-y-3">
            <a href={encounter.loginUrl} className="btn btn-primary w-full text-center">
              {t("Join with account")}
            </a>
            <div className="relative">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-border" />
              </div>
              <div className="relative flex justify-center text-xs">
                <span className="px-2 text-foreground-secondary bg-bg-secondary">{t("or")}</span>
              </div>
            </div>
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
  ink = "text-primary",
  value = "font-medium text-foreground",
}: {
  icon: typeof calendarMini;
  label: string;
  children: React.ReactNode;
  tone?: string;
  ink?: string;
  value?: string;
}) {
  return (
    <div className={`flex items-center gap-2.5 p-3 rounded-lg ${tone}`}>
      <Icon icon={icon} className={`h-5 w-5 ${ink}`} />
      <div>
        <div className="text-xs text-foreground-secondary uppercase tracking-wide">{label}</div>
        <div className={value}>{children}</div>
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
  const [qrOpen, setQrOpen] = useState(false);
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
  const spotsInk = encounter.isFull
    ? "text-danger"
    : encounter.spotsRemaining === 1
      ? "text-warning-text"
      : "text-primary";
  const showCalendar = encounter.standing === "visitor" || encounter.standing === "creator";
  const actions = (shown: string) => (
    <>
      <div className={shown}>
        <Rsvp encounter={encounter} t={t} />
        {encounter.standing === "creator" && (
          <OrganizerShare encounter={encounter} t={t} onQr={() => setQrOpen(true)} />
        )}
      </div>
      {showCalendar && (
        <div className={shown}>
          <CalendarMenu encounter={encounter} t={t} />
        </div>
      )}
    </>
  );
  return (
    <Shell shell={shell} parleyRoom={parleyRoom}>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 max-w-5xl mx-auto">
        <div className="lg:col-span-2 card card-body flex flex-col gap-4">
          <Heading encounter={encounter} t={t} />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {encounter.game !== "" && (
              <Fact icon={puzzlePieceOutline} label={t("Game")}>
                {encounter.game}
              </Fact>
            )}
            <Fact icon={calendarOutline} label={t("When")}>
              <time dateTime={encounter.startIso}>{encounter.when}</time>
            </Fact>
            {encounter.place !== "" && (
              <Fact icon={mapPinOutline} label={t("Where")}>
                {encounter.place}
              </Fact>
            )}
            <Fact
              icon={usersOutline}
              label={t("Spots")}
              tone={spotsTone}
              ink={spotsInk}
              value={`font-semibold ${encounter.isFull || encounter.spotsRemaining === 1 ? spotsInk : "text-foreground"}`}
            >
              {spots}
            </Fact>
          </div>
          {actions("lg:hidden")}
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
          {actions("hidden lg:block")}
          <section className="card" aria-labelledby="encounter-attending">
            <div className="card-body">
              <h3
                id="encounter-attending"
                className="text-xs text-foreground-secondary uppercase tracking-wide mb-3"
              >
                {`${t("Attending")} (${encounter.rsvpCount})`}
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
                  <div className="font-medium text-foreground" data-ph-public>
                    {encounter.creator.name}
                  </div>
                  {encounter.creatorDiscord !== "" && (
                    <div className="mt-1">
                      <Copy variant="chip" text={`@${encounter.creatorDiscord}`} />
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
          <Countdown startUtc={encounter.startUtc} t={t} />
          {encounter.standing === "creator" && (
            <Dialog
              id="qr-modal"
              open={qrOpen}
              onClose={() => setQrOpen(false)}
              labelledBy="qr-modal-image"
              className="rounded-2xl p-6"
            >
              <img
                id="qr-modal-image"
                src={encounter.qrUrl}
                alt={t("QR Code")}
                width={240}
                height={240}
                className="rounded-lg"
              />
            </Dialog>
          )}
        </div>
      </div>
    </Shell>
  );
}
