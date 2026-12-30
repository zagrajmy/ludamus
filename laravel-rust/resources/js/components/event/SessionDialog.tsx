import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import { type FormEvent, useCallback, useLayoutEffect, useRef, useState } from "react";

import type { RosterSeat } from "../../generated/RosterSeat";
import type { Sync } from "../../generated/Sync";
import type { EnrollFooterState, Roster, Session } from "./schedule";
import type { EditErrors, SessionEditForm } from "./SessionEditFields";

import { csrfToken } from "../../csrf";
import { useT } from "../../i18n";
import { closeSessionDialog, releaseCards, resetScroll, suppressCard } from "../../session-morph";
import { Button, DialogCloseButton } from "../../tessera/Button";
import { Copy } from "../../tessera/Copy";
import { Dialog } from "../../tessera/Dialog";
import { Avatar } from "../Avatar";
import { FieldAnswers } from "../FieldAnswers";
import { GuildNotch } from "../GuildMark";
import { Icon } from "../Icon";
import {
  arrowRightOnRectangleMini,
  calendarDaysMini,
  checkCircleMini,
  clockMini,
  cog6ToothMini,
  mapPinMini,
  pencilSquareMini,
  starMini,
  userGroupMini,
  userGroupOutline,
  userPlusMini,
  usersMini,
  xMarkMini,
} from "../icons";
import { ADULT } from "./Availability";
import { Bookmark } from "./Bookmark";
import { Location } from "./Location";

const STACKED_FACES = 4;

const ROSTER_ROW = "flex items-center justify-between p-3 rounded-xl";
const OWN_ROW = "bg-coral-50 dark:bg-coral-950 border border-coral-200 dark:border-coral-800";
const OTHER_ROW = "bg-warm-100 dark:bg-neutral-800";

function You() {
  const { t } = useT();
  return <span className="text-xs font-medium text-coral-600">{t("You")}</span>;
}

function ConfirmedRow({ seat }: { seat: RosterSeat }) {
  return (
    <div className={`${ROSTER_ROW} ${seat.me ? OWN_ROW : OTHER_ROW}`}>
      <div className="flex items-center gap-3">
        <Avatar name={seat.name} url={seat.url} flagged={seat.flagged} />
        <span className="font-medium text-foreground" data-ph-mask="">
          {seat.name}
        </span>
      </div>
      <div className="flex items-center gap-2">
        {seat.discord !== null && <Copy variant="chip" text={`@${seat.discord}`} />}
        {seat.me && <You />}
      </div>
    </div>
  );
}

function WaitingRow({ seat, position }: { seat: RosterSeat; position: number }) {
  const { t } = useT();
  return (
    <div className={`${ROSTER_ROW} ${seat.me ? OWN_ROW : OTHER_ROW}`}>
      <div className="flex items-center gap-3">
        <span
          className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-semibold bg-warning-light text-warning-text"
          aria-label={`${t("Waiting list position")} ${position}`}
        >
          {position}
        </span>
        <span className="font-medium text-foreground" data-ph-mask="">
          {seat.name}
        </span>
      </div>
      <div className="flex items-center gap-2">
        {seat.me && <You />}
        <span className="text-xs text-foreground-muted">{seat.joined}</span>
      </div>
    </div>
  );
}

/** The seats as last answered, or as the viewer's click is about to make them. */
export type Live = Omit<Sync, "error" | "notice" | "session">;

function SessionRoster({
  session,
  live,
  takingPart,
}: {
  session: Session;
  live: Live;
  takingPart: boolean;
}) {
  const { t, tc } = useT();
  const people = takingPart
    ? tc("session roster taking part", "Participants")
    : tc("session roster playing", "Participants");
  const confirmed = live.confirmed;
  const waiting = live.queue;
  const tone =
    live.enrolled >= live.limit
      ? "text-coral-700 dark:text-coral-400"
      : "text-teal-700 dark:text-teal-400";
  const count = (
    <>
      {live.enrolled}
      {session.takesEnrollment && `/${live.limit}`}
    </>
  );
  return (
    <Popover>
      <PopoverTrigger
        data-roster={session.id}
        data-roster-enrolled={live.enrolled}
        data-roster-waiting={live.waiting}
        data-roster-status={live.status ?? ""}
        className="inline-flex items-center gap-2 min-w-0 rounded-lg cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        <span className="sr-only">{people}</span>
        <span className="flex -space-x-2" aria-hidden="true" hidden={confirmed.length === 0}>
          {confirmed.slice(0, STACKED_FACES).map((face, index) => (
            <span key={`${index}-${face.name}`} className="relative shrink-0">
              <Avatar name={face.name} url={face.url} size="size-7" flagged={face.flagged} />
            </span>
          ))}
        </span>
        {session.takesEnrollment && (
          <>
            {live.enrolled === 0 && (
              <Icon icon={usersMini} className="size-4 text-foreground-muted/80" />
            )}
            <span className="sr-only">{t("Capacity")}:</span>
            <span className={`font-medium tabular-nums ${tone}`}>{count}</span>
            <span
              className="inline-flex items-center gap-1.5"
              data-roster-waiting-block=""
              hidden={live.waiting === 0}
            >
              <span className="text-foreground-muted/70" aria-hidden="true">
                ·
              </span>
              <span className="text-warning-text">
                {live.waiting} {t("waiting")}
              </span>
            </span>
          </>
        )}
      </PopoverTrigger>
      <PopoverContent
        side="bottom"
        align="end"
        sideOffset={8}
        aria-label={people}
        className="z-50 w-80 max-w-[calc(100vw-2rem)] max-h-96 overflow-y-auto rounded-xl border border-border bg-bg-secondary p-4 shadow-(--shadow-elevated)"
      >
        {confirmed.length > 0 && (
          <section>
            <h3 className="font-semibold mb-3 text-foreground-secondary">
              {takingPart
                ? tc("session roster taking part", "Enrolled")
                : tc("session roster playing", "Enrolled")}{" "}
              ({count})
            </h3>
            <div className="space-y-2 mb-4">
              {confirmed.map((seat, index) => (
                <ConfirmedRow key={`${index}-${seat.name}`} seat={seat} />
              ))}
            </div>
          </section>
        )}
        {waiting.length > 0 && (
          <section>
            <h3 className="font-semibold mb-3 text-foreground-secondary">{t("Waiting List")}</h3>
            <div className="space-y-2">
              {waiting.map((seat, index) => (
                <WaitingRow key={`${index}-${seat.name}`} seat={seat} position={index + 1} />
              ))}
            </div>
          </section>
        )}
        {confirmed.length === 0 && waiting.length === 0 && (
          <div className="flex items-center justify-center p-4 border-2 border-dashed border-border rounded-xl">
            <span className="text-sm text-foreground-muted">
              {t("No participants enrolled yet.")}
            </span>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

function Facts({ session, slug, mapId }: { session: Session; slug: string; mapId: number | null }) {
  const { t } = useT();
  return (
    <div className="flex items-end gap-3 mb-6" data-session-facts="">
      <div className="flex flex-1 min-w-0 flex-wrap items-end gap-x-5 gap-y-2 text-sm text-foreground-secondary">
        <span className="inline-flex items-center gap-1.5 min-w-0">
          <Icon icon={calendarDaysMini} className="size-4 text-foreground-muted/80" />
          <span>
            {session.dateLabel} · <span className="tabular-nums">{session.hoursLabel}</span>
          </span>
        </span>
        {session.crumbs.length > 0 && (
          <span className="flex items-center gap-1.5 min-w-0" data-morph="venue">
            <Icon
              icon={mapPinMini}
              className="size-4 text-foreground-muted/80 max-[400px]:hidden"
            />
            <Location session={session} slug={slug} mapId={mapId} />
          </span>
        )}
        {session.duration !== "" && (
          <span className="inline-flex items-center gap-1.5 min-w-0">
            <Icon icon={clockMini} className="size-4 text-foreground-muted/80" />
            <span className="sr-only">{t("Duration:")}</span>
            {session.duration}
          </span>
        )}
        {session.minAge > 0 && (
          <span
            className={`tabular-nums ${
              session.minAge >= ADULT ? "font-medium text-coral-700 dark:text-coral-400" : ""
            }`}
            title={`${t("Minimum age")}: ${session.minAge} ${t("years")}`}
          >
            <span className="sr-only">{t("Minimum age")}:</span>
            {session.minAge}+
          </span>
        )}
      </div>
      {!session.takesEnrollment && (
        <Bookmark session={session} wrapper="shrink-0 min-w-14 flex justify-end" />
      )}
    </div>
  );
}

function About({ session, roster }: { session: Session; roster: Roster | null }) {
  const { t } = useT();
  return (
    <>
      {session.description !== "" && (
        <div className="mb-6">
          <h3
            className="text-sm font-semibold mb-2 text-foreground-secondary"
            data-morph="desc-label"
          >
            {t("About this session")}
          </h3>
          {roster === null ? (
            <div className="prose prose-sm dark:prose-invert max-w-none text-foreground">
              <p>{session.description}</p>
            </div>
          ) : (
            <div
              className="prose prose-sm dark:prose-invert max-w-none text-foreground prose-p:text-foreground prose-p:leading-5 prose-li:leading-5"
              data-session-description
              dangerouslySetInnerHTML={{ __html: roster.descriptionHtml }}
            />
          )}
        </div>
      )}
      {roster !== null && roster.fields.length > 0 && (
        <div className="mb-6" data-session-fields>
          <FieldAnswers answers={roster.fields} />
        </div>
      )}
    </>
  );
}

/**
 * Django's `components/cover-heading.html`: the cover with the title printed on it. The card and
 * the dialog's hero are this one component, so the card-to-dialog morph only moves and grows it.
 */
export function CoverHeading({
  url,
  title,
  titleId,
  dialogId,
  titleInset = "ps-4 pb-3",
  lazyCover = false,
  floor,
}: {
  url: string;
  title: string;
  titleId?: string;
  dialogId?: string;
  titleInset?: string;
  lazyCover?: boolean;
  floor: string;
}) {
  return (
    <div
      className={`relative mx-1 mt-1 flex shrink-0 flex-col justify-end overflow-hidden rounded-xl ${floor}`}
      data-cover=""
    >
      <img
        src={url}
        alt=""
        width={640}
        height={360}
        loading={lazyCover ? "lazy" : undefined}
        className="absolute inset-0 size-full rounded-xl bg-neutral-800 object-cover"
        data-morph="cover"
        data-cover-image=""
      />
      <div
        className={`relative scrim-title rounded-b-xl ${titleInset} pt-20 ${dialogId === undefined ? "pe-4" : "pe-14"}`}
        data-morph="scrim"
      >
        <h3
          id={titleId}
          className="w-fit wrap-anywhere text-pretty text-3xl font-bold leading-tight tracking-tight text-white print:text-lg"
          data-morph="cover-title"
        >
          {title}
        </h3>
      </div>
      <div className="absolute top-1 right-1 size-11" data-morph="close">
        {dialogId !== undefined && <DialogCloseButton dialogId={dialogId} onCover />}
      </div>
    </div>
  );
}

function Body({
  session,
  roster,
  live,
  slug,
  covered,
  takingPart,
}: {
  session: Session;
  roster: Roster | null;
  live: Live;
  slug: string;
  takingPart: boolean;
  covered: boolean;
}) {
  const { t } = useT();
  const sessionUrl =
    typeof window === "undefined"
      ? ""
      : `${window.location.origin}/event/${slug}/?session=${session.id}`;
  return (
    <div
      className={
        covered ? undefined : "flex-auto min-h-0 overflow-y-auto [-webkit-overflow-scrolling:touch]"
      }
      data-session-body={session.id}
    >
      <div className="scrollview-fade scrollview-fade-y-12 px-6 py-4 text-foreground">
        <div data-session-info>
          <div className="flex items-center justify-between gap-3 mb-4 flex-wrap text-sm">
            {session.host !== "" && (
              <div className="flex items-center gap-3 min-w-0">
                <span className="shrink-0 relative" data-morph="avatar">
                  <Avatar
                    name={session.host}
                    url={session.hostAvatar}
                    size="size-9"
                    flagged={session.hostFlagged}
                  />
                  <GuildNotch
                    guild={session.guild}
                    flagged={session.hostFlagged}
                    ring="ring-2 ring-bg-secondary"
                  />
                </span>
                <div className="flex items-center gap-x-3 gap-y-0.5 flex-wrap min-w-0">
                  <div className="font-medium text-foreground" data-morph="host" data-ph-public="">
                    {session.host}
                  </div>
                  {roster?.hostDiscord != null && (
                    <>
                      <span className="text-foreground-muted/70 select-none" aria-hidden="true">
                        ·
                      </span>
                      <Copy variant="chip" text={`@${roster.hostDiscord}`} />
                    </>
                  )}
                </div>
              </div>
            )}
            {(session.takesEnrollment || live.enrolled > 0) && (
              <span className="relative shrink-0">
                <SessionRoster session={session} live={live} takingPart={takingPart} />
              </span>
            )}
          </div>
          <Facts session={session} slug={slug} mapId={roster?.mapId ?? null} />
          <About session={session} roster={roster} />
        </div>
        {roster?.footer && !roster.footer.available && roster.footer.ended && (
          <>
            {live.status === "confirmed" && (
              <p className="text-sm text-foreground-secondary">
                {t("You are enrolled in this session")}
              </p>
            )}
            {live.status === "waiting" && (
              <p className="text-sm text-foreground-secondary">
                {t("You are on the waiting list")}
              </p>
            )}
          </>
        )}
        <p className="mt-6 text-xs text-foreground-muted">
          <a
            href={roster?.reportUrl ?? `/report/?url=${encodeURIComponent(sessionUrl)}`}
            rel="nofollow"
            className="underline decoration-foreground-muted/50 hover:text-primary"
          >
            {t("Report this session")}
          </a>
        </p>
      </div>
    </div>
  );
}

/**
 * Django's session modal: Tessera's `Dialog` (`modal modal-capped`), filled in as the roster arrives.
 * One per session the page has opened, each kept in the page once closed, as Django's fetched
 * dialogs stay, so a reopen is instant and the morph has something to land on.
 */
export function SessionDialog({
  session,
  open,
  roster,
  slug,
  signedIn,
  anonymous,
  takingPart,
  onClose,
  nodeRef,
}: {
  session: Session;
  open: boolean;
  roster: Roster | null;
  slug: string;
  signedIn: boolean;
  anonymous: boolean;
  takingPart: boolean;
  onClose: () => void;
  nodeRef: (node: HTMLDialogElement | null) => void;
}) {
  const { t } = useT();
  const dialog = useRef<HTMLDialogElement>(null);
  const attach = useCallback(
    (node: HTMLDialogElement | null) => {
      dialog.current = node;
      nodeRef(node);
    },
    [nodeRef],
  );
  const selected = open ? session : null;
  const loaded = roster?.sessionId === session.id ? roster : null;
  const fromProps = (): Live => ({
    status: loaded?.footer?.status ?? null,
    enrolled: loaded?.seats.enrolled ?? session.enrolled,
    waiting: loaded?.seats.waiting ?? session.waiting,
    limit: loaded?.seats.limit ?? session.limit,
    confirmed: loaded?.confirmed ?? [],
    queue: loaded?.waiting ?? [],
  });
  const [live, setLive] = useState<Live>(fromProps);
  const [shown, setShown] = useState(loaded);
  if (shown !== loaded) {
    setShown(loaded);
    setLive(fromProps());
  }
  const [editing, setEditing] = useState<Editor | null>(null);
  const [editFailed, setEditFailed] = useState(false);
  if (editing !== null && (selected === null || editing.form.sessionId !== selected.id)) {
    setEditing(null);
  }

  useLayoutEffect(() => {
    const element = dialog.current;
    if (element === null || !element.isConnected) {
      return;
    }
    if (open && !element.open) {
      element.showModal();
      element.querySelector<HTMLElement>("[data-modal-close]")?.focus();
      resetScroll(element);
      suppressCard(session.id);
    }
    if (!open && element.open) {
      element.close();
      releaseCards();
    }
  }, [open, session.id]);

  const dialogId = `session-${session.id}`;
  const titleId = `${dialogId}-title`;
  const cover = session.coverUrl;
  const editUrl = loaded?.editUrl ?? null;
  const openEditor = async () => {
    if (editUrl === null) return;
    setEditFailed(false);
    try {
      const [response, fields] = await Promise.all([
        fetch(editUrl, {
          credentials: "same-origin",
          headers: { Accept: "application/json", "hx-request": "true" },
        }),
        import("./SessionEditFields"),
      ]);
      if (!response.ok) throw new Error(`the editor answered ${response.status}`);
      setEditing({ form: (await response.json()) as SessionEditForm, fields });
    } catch {
      setEditFailed(true);
    }
  };
  return (
    <Dialog
      ref={attach}
      id={dialogId}
      labelledBy={titleId}
      capped
      className="max-w-200 w-[calc(100%-0.5rem)]"
      onClose={onClose}
      onDismiss={closeSessionDialog}
    >
      {editing !== null ? (
        <>
          <h3 id={titleId} hidden>
            {session.title}
          </h3>
          <EditPane editor={editing} dialogId={dialogId} onCancel={() => setEditing(null)} />
        </>
      ) : cover === null ? (
        <>
          <div className="px-6 py-4 border-b border-border flex items-center justify-between shrink-0">
            <h3
              id={titleId}
              className="min-w-0 wrap-break-word text-lg font-semibold text-foreground"
              data-morph="title"
            >
              {session.title}
            </h3>
            <DialogCloseButton dialogId={dialogId} />
          </div>
          <Body
            session={session}
            roster={loaded}
            live={live}
            slug={slug}
            takingPart={takingPart}
            covered={false}
          />
        </>
      ) : (
        <div
          className="@container flex-auto min-h-0 overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch] has-[>[data-session-body][hidden]]:flex-none"
          data-session-scroll=""
        >
          <CoverHeading
            url={cover}
            title={session.title}
            titleId={titleId}
            dialogId={dialogId}
            floor="cover-hero"
          />
          <Body
            session={session}
            roster={loaded}
            live={live}
            slug={slug}
            takingPart={takingPart}
            covered
          />
        </div>
      )}
      {editing === null && editFailed && (
        <div role="alert" className="mx-6 mt-4 alert alert-danger text-sm shrink-0">
          {t("Could not open the editor. Please try again.")}
        </div>
      )}
      {editing === null && editUrl !== null && (
        <div
          className="modal-footer-lg px-6 pt-4 flex items-center justify-between gap-2 border-t border-border shrink-0 bg-bg-secondary"
          data-session-edit-footer={session.id}
        >
          <div className="btn-strip-compact">
            <Button
              type="button"
              variant="secondary"
              size="btn-sm"
              icon={pencilSquareMini}
              onClick={() => void openEditor()}
            >
              {t("Edit session")}
            </Button>
          </div>
        </div>
      )}
      {editing === null && signedIn && loaded?.footer && (
        <EnrollFooter
          session={session}
          slug={slug}
          footer={loaded.footer}
          opensLabel={loaded.opensLabel}
          live={live}
          setLive={setLive}
        />
      )}
      {editing === null && !signedIn && loaded?.opensLabel && (
        <div
          className="modal-footer-lg px-6 pt-4 flex items-center justify-end gap-2 border-t border-border shrink-0 bg-bg-secondary"
          data-morph="footer"
          data-session-footer={session.id}
        >
          <OpensLater sessionId={session.id} label={loaded.opensLabel} />
        </div>
      )}
      {session.takesEnrollment && session.enrollmentOpen && !signedIn && (
        <div
          className="modal-footer-lg px-6 pt-4 flex items-center justify-between gap-2 border-t border-border shrink-0 bg-bg-secondary"
          data-morph="footer"
          data-session-footer={session.id}
        >
          <div className="btn-strip-compact" />
          <div className="flex items-center gap-2">
            {anonymous ? (
              <a
                href={`/event/${slug}/session/${session.id}/enrollment/anonymous`}
                className={`btn text-sm ${loaded?.anonymousSeat ? "bg-warning text-white" : "btn-primary"}`}
              >
                <Icon
                  icon={loaded?.anonymousSeat ? cog6ToothMini : userPlusMini}
                  className="w-4 h-4"
                />{" "}
                {loaded?.anonymousSeat ? t("Manage Enrollment") : t("Enroll Anonymously")}
              </a>
            ) : (
              <a
                href={`/crowd/auth0/do/login?next=/event/${slug}/%3Fsession%3D${session.id}`}
                className="btn btn-primary text-sm"
              >
                <Icon icon={arrowRightOnRectangleMini} className="w-4 h-4" /> {t("Login to Enroll")}
              </a>
            )}
          </div>
        </div>
      )}
    </Dialog>
  );
}

type Editor = { form: SessionEditForm; fields: typeof import("./SessionEditFields") };

function EditPane({
  editor: {
    form,
    fields: { editBody, SessionEditFields },
  },
  dialogId,
  onCancel,
}: {
  editor: Editor;
  dialogId: string;
  onCancel: () => void;
}) {
  const { t } = useT();
  const [errors, setErrors] = useState<EditErrors>({});
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const body = editBody(event.currentTarget);
    setBusy(true);
    setFailed(false);
    try {
      const response = await fetch(form.action, {
        method: "POST",
        credentials: "same-origin",
        headers: {
          Accept: "application/json",
          "hx-request": "true",
          "X-CSRF-TOKEN": csrfToken(),
        },
        body,
      });
      if (response.status === 422) {
        const answer = (await response.json()) as { errors?: Record<string, string[]> };
        setErrors(
          Object.fromEntries(
            Object.entries(answer.errors ?? {}).map(([name, messages]) => [name, messages[0]]),
          ),
        );
        return;
      }
      if (!response.ok) throw new Error(`the save answered ${response.status}`);
      const trigger = JSON.parse(response.headers.get("hx-trigger") ?? "{}") as Record<
        string,
        unknown
      >;
      for (const [name, detail] of Object.entries(trigger)) {
        document.body.dispatchEvent(new CustomEvent(name, { detail }));
      }
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      id={`session-${form.sessionId}-edit-form`}
      className="flex flex-col min-h-0 flex-auto text-foreground"
      method="post"
      action={form.action}
      onSubmit={(event) => void submit(event)}
      noValidate
    >
      <div className="@container flex-auto min-h-0 overflow-y-auto">
        {failed && (
          <div role="alert" className="mx-6 my-4 alert alert-danger text-sm">
            {t("Something went wrong. Try again.")}
          </div>
        )}
        <SessionEditFields form={form} errors={errors} dialogId={dialogId} autoFocus />
      </div>
      <div className="modal-footer-lg px-6 pt-4 flex items-center justify-end gap-2 border-t border-border shrink-0">
        <Button type="button" variant="secondary" fullWidthMobile={false} onClick={onCancel}>
          {t("Cancel")}
        </Button>
        <Button fullWidthMobile={false} disabled={busy}>
          {t("Save changes")}
        </Button>
      </div>
    </form>
  );
}

const withoutViewer = (faces: RosterSeat[]) => {
  const at = faces.findIndex((other) => other.me);
  return at === -1 ? faces : [...faces.slice(0, at), ...faces.slice(at + 1)];
};

function optimistic(live: Live, value: string, viewer: RosterSeat): Live {
  if (value === "enroll") {
    return { ...live, enrolled: live.enrolled + 1, confirmed: [...live.confirmed, viewer] };
  }
  if (value === "waitlist") {
    return { ...live, waiting: live.waiting + 1, queue: [...live.queue, viewer] };
  }
  if (live.status === "waiting") {
    return { ...live, waiting: live.waiting - 1, queue: withoutViewer(live.queue) };
  }
  return { ...live, enrolled: live.enrolled - 1, confirmed: withoutViewer(live.confirmed) };
}

const isSync = (value: unknown): value is Sync =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as Sync).enrolled === "number" &&
  Array.isArray((value as Sync).confirmed);

function OpensLater({ sessionId, label }: { sessionId: number; label: string }) {
  const { t } = useT();
  const id = `enroll-opens-${sessionId}`;
  return (
    <div className="flex items-center gap-2.5">
      <span id={id} className="text-xs text-right text-foreground-muted">
        {label}
      </span>
      <Button
        type="button"
        size="btn"
        icon={userPlusMini}
        disabled
        className="text-sm"
        aria-describedby={id}
      >
        {t("Enroll")}
      </Button>
    </div>
  );
}

const PRIMARY_SEAM =
  "w-px before:block before:top-0 before:-bottom-0.5 relative before:absolute before:inset-0 after:block after:absolute after:inset-0 after:top-0 after:z-10 after:bg-[hsl(9,90%,69%)] before:bg-[#C54B2F]";
const SEAM =
  "after:content-[''] after:block after:w-px after:h-[calc(100%+2px)] after:bg-border/80";

function EnrollFooter({
  session,
  slug,
  footer,
  opensLabel,
  live,
  setLive,
}: {
  session: Session;
  slug: string;
  footer: EnrollFooterState;
  opensLabel: string | null;
  live: Live;
  setLive: (live: Live) => void;
}) {
  const { t } = useT();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const busy = useRef(false);
  const url = `/event/${slug}/session/${session.id}/enrollment/`;
  const enrolled = live.status === "confirmed";
  const waiting = live.status === "waiting";
  const full = live.limit > 0 && live.enrolled >= live.limit;
  if (footer.action === "session-full") {
    return (
      <div
        className="modal-footer-lg px-6 pt-4 flex items-center justify-end gap-2 border-t border-border shrink-0 bg-bg-secondary"
        data-morph="footer"
        data-session-footer={session.id}
      >
        <Button
          type="button"
          variant="secondary"
          size="btn"
          icon={userPlusMini}
          disabled
          className="text-sm"
        >
          {t("Session full")}
        </Button>
      </div>
    );
  }
  if (footer.hosting !== null && !(enrolled || waiting)) {
    return (
      <div
        className="modal-footer-lg px-6 pt-4 flex items-center justify-end gap-2 border-t border-border shrink-0 bg-bg-secondary"
        data-morph="footer"
        data-session-footer={session.id}
      >
        <span className="inline-flex items-center gap-1 text-sm font-medium text-foreground-secondary">
          <Icon icon={starMini} className="w-4 h-4" /> {t("You're running this")}
        </span>
        {footer.hosting.enrollUrl !== null && (
          <Button href={footer.hosting.enrollUrl} variant="secondary" icon={userGroupOutline}>
            {t("Enroll others…")}
          </Button>
        )}
      </div>
    );
  }
  if (!footer.available && (footer.ended || !(enrolled || waiting))) {
    const release = footer.holdsForOthers && !footer.ended;
    return notice === "" && opensLabel === null && !release ? null : (
      <div
        className="modal-footer-lg px-6 pt-4 flex items-center justify-end gap-2 border-t border-border shrink-0 bg-bg-secondary"
        data-morph="footer"
        data-session-footer={session.id}
      >
        <div className="flex flex-col items-end gap-1.5">
          {notice !== "" && (
            <p
              className="text-xs text-foreground-muted flex items-center gap-1 text-right"
              role="status"
              aria-live="polite"
            >
              <Icon icon={checkCircleMini} className="w-3.5 h-3.5 shrink-0" />
              <span>{notice}</span>
            </p>
          )}
          {opensLabel !== null && <OpensLater sessionId={session.id} label={opensLabel} />}
          {release && (
            <a href={url} className="btn btn-secondary text-sm">
              <Icon icon={userGroupMini} className="size-4" />{" "}
              {t("Manage the seats you booked for others…")}
            </a>
          )}
        </div>
      </div>
    );
  }
  const act = async (value: string, confirmation: string) => {
    if (busy.current || (confirmation !== "" && !globalThis.confirm(confirmation))) {
      return;
    }
    busy.current = true;
    const before = live;
    setLive(optimistic(before, value, footer.viewer));
    setError("");
    try {
      const response = await fetch(url, {
        method: "POST",
        credentials: "same-origin",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
          "X-Enroll-Footer": "1",
          "X-CSRF-TOKEN": csrfToken(),
        },
        body: new URLSearchParams({ [`user_${footer.viewerId}`]: value }),
      });
      if (response.redirected) {
        globalThis.location.assign(url);
        return;
      }
      const answer: unknown = await response.json();
      if (!isSync(answer)) {
        throw new Error("the answer carries no seats");
      }
      setLive({
        status: answer.status,
        enrolled: answer.enrolled,
        waiting: answer.waiting,
        limit: answer.limit,
        confirmed: answer.confirmed,
        queue: answer.queue,
      });
      setError(answer.error);
      setNotice(answer.notice);
    } catch {
      setLive(before);
      setError(t("Something went wrong. Try again."));
    } finally {
      busy.current = false;
    }
  };
  const groupLabel = footer.available
    ? t("Enroll with others…")
    : t("Manage the seats you booked for others…");
  let content;
  if (enrolled || waiting) {
    const confirmation = enrolled
      ? footer.available
        ? full
          ? t(
              "This session is full — cancelling hands your seat to the next person waiting. Cancel anyway?",
            )
          : ""
        : full
          ? t(
              "Enrollment is closed — your seat goes to the next person waiting and you cannot take it back. Cancel anyway?",
            )
          : t(
              "Enrollment is closed — once you give up your seat you cannot take it back. Cancel anyway?",
            )
      : footer.available
        ? ""
        : t(
            "Enrollment is closed — once you leave the waiting list you cannot rejoin it. Leave anyway?",
          );
    content = (
      <div className="flex items-center gap-2.5">
        <span
          className={`inline-flex items-center gap-1 text-sm font-medium ${enrolled ? "text-success-text" : "text-warning-text"}`}
        >
          <Icon icon={enrolled ? checkCircleMini : clockMini} className="w-4 h-4" />{" "}
          {enrolled ? t("You're enrolled") : t("On the waiting list")}
        </span>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="secondary"
            size="btn-sm"
            icon={xMarkMini}
            data-agent-confirm={confirmation || (enrolled ? t("Cancel") : t("Leave"))}
            onClick={() => void act("cancel", confirmation)}
          >
            {enrolled ? t("Cancel") : t("Leave")}
          </Button>
          <a href={url} className="btn btn-secondary text-sm px-2.5" title={groupLabel}>
            <Icon icon={userGroupMini} className="w-4 h-4" />
            <span className="sr-only">{groupLabel}</span>
          </a>
        </div>
      </div>
    );
  } else {
    const value = full ? "waitlist" : "enroll";
    const variant = full ? "btn-secondary" : "btn-primary";
    content = (
      <span className="inline-flex items-stretch">
        <Button
          type="button"
          variant={full ? "secondary" : "primary"}
          size="btn-sm"
          icon={full ? clockMini : userPlusMini}
          className={`rounded-r-none ${full ? "border-r-0" : ""}`}
          onClick={() => void act(value, "")}
        >
          {full ? t("Join waiting list") : t("Enroll")}
        </Button>
        <span className={full ? SEAM : PRIMARY_SEAM} />
        <a
          href={url}
          className={`btn text-sm rounded-l-none border-l-0 ${variant}`}
          title={groupLabel}
        >
          {t("with others")}
        </a>
      </span>
    );
  }
  return (
    <div
      className="modal-footer-lg px-6 pt-4 flex items-center justify-end gap-2 border-t border-border shrink-0 bg-bg-secondary"
      data-morph="footer"
      data-session-footer={session.id}
    >
      <div className="flex flex-col items-end gap-1.5">
        {error !== "" && (
          <p className="text-xs text-danger-text text-right" role="alert">
            {error}
          </p>
        )}
        {content}
      </div>
    </div>
  );
}
