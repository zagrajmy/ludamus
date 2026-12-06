import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import { useEffect, useRef } from "react";

import type { Face, Roster, Session } from "./schedule";

import { useT } from "../../i18n";
import { Avatar } from "../Avatar";
import { Icon } from "../Icon";
import {
  arrowRightOnRectangleMini,
  calendarDaysMini,
  clockMini,
  mapPinMini,
  xMarkMini,
} from "../icons";
import { Location } from "./Location";

/** Faces the roster button stacks before the count. */
const STACKED_FACES = 4;

function RosterRow({ face }: { face: Face }) {
  return (
    <div className="flex items-center justify-between p-3 rounded-xl bg-warm-100 dark:bg-neutral-800">
      <div className="flex items-center gap-3">
        <Avatar name={face.name} url={face.url} />
        <span className="font-medium text-foreground">{face.name}</span>
      </div>
    </div>
  );
}

/** Django's `_session_roster.html`: the stacked faces and seat count, the full list behind them. */
function SessionRoster({ session, roster }: { session: Session; roster: Roster | null }) {
  const { t, tc } = useT();
  const confirmed = roster?.confirmed ?? [];
  const waiting = roster?.waiting ?? [];
  const tone = session.enrolled >= session.limit ? "text-coral-700 dark:text-coral-400" : "";
  const count = (
    <>
      {session.enrolled}
      {session.takesEnrollment && `/${session.limit}`}
    </>
  );
  return (
    <Popover>
      <PopoverTrigger className="inline-flex items-center gap-2 min-w-0 rounded-lg cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
        <span className="sr-only">{tc("session roster playing", "Participants")}</span>
        <span className="flex -space-x-2" aria-hidden="true">
          {confirmed.slice(0, STACKED_FACES).map((face, index) => (
            <span key={`${index}-${face.name}`} className="relative shrink-0">
              <Avatar name={face.name} url={face.url} size="size-7" />
            </span>
          ))}
        </span>
        <span className="sr-only">{t("Capacity")}:</span>
        <span className={`font-medium tabular-nums ${tone}`}>{count}</span>
        {session.waiting > 0 && (
          <span className="inline-flex items-center gap-1.5">
            <span className="text-foreground-muted/70" aria-hidden="true">
              ·
            </span>
            <span className="text-warning-text">
              {session.waiting} {t("waiting")}
            </span>
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent
        side="bottom"
        align="end"
        sideOffset={8}
        aria-label={tc("session roster playing", "Participants")}
        className="z-50 w-80 max-w-[calc(100vw-2rem)] max-h-96 overflow-y-auto rounded-xl border border-border bg-bg-secondary p-4 shadow-(--shadow-elevated)"
      >
        {confirmed.length > 0 && (
          <section>
            <h3 className="font-semibold mb-3 text-foreground-secondary">
              {tc("session roster playing", "Enrolled")} ({count})
            </h3>
            <div className="space-y-2 mb-4">
              {confirmed.map((face, index) => (
                <RosterRow key={`${index}-${face.name}`} face={face} />
              ))}
            </div>
          </section>
        )}
        {waiting.length > 0 && (
          <section>
            <h3 className="font-semibold mb-3 text-foreground-secondary">{t("Waiting List")}</h3>
            <div className="space-y-2">
              {waiting.map((face, index) => (
                <RosterRow key={`${index}-${face.name}`} face={face} />
              ))}
            </div>
          </section>
        )}
        {confirmed.length > 0 && waiting.length === 0 && (
          <div className="text-center py-2 text-foreground-muted">
            <p className="text-sm">{t("No one on the waiting list.")}</p>
          </div>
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

function Facts({ session, slug }: { session: Session; slug: string }) {
  const { t } = useT();
  return (
    <div className="flex items-end gap-3 mb-6">
      <div className="flex flex-1 min-w-0 flex-wrap items-end gap-x-5 gap-y-2 text-sm text-foreground-secondary">
        <span className="inline-flex items-center gap-1.5 min-w-0">
          <Icon icon={calendarDaysMini} className="size-4 text-foreground-muted/80" />
          <span>
            {session.whenLabel} ·{" "}
            <span className="tabular-nums">
              {session.startLabel}–{session.endLabel}
            </span>
          </span>
        </span>
        {session.crumbs.length > 0 && (
          <span className="flex items-center gap-1.5 min-w-0">
            <Icon icon={mapPinMini} className="size-4 text-foreground-muted/80" />
            <Location session={session} slug={slug} />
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
            className="tabular-nums"
            title={`${t("Minimum age")}: ${session.minAge} ${t("years")}`}
          >
            <span className="sr-only">{t("Minimum age")}:</span>
            {session.minAge}+
          </span>
        )}
      </div>
    </div>
  );
}

function About({ session, roster }: { session: Session; roster: Roster | null }) {
  const { t } = useT();
  return (
    <>
      {session.description !== "" && (
        <div className="mb-6">
          <h3 className="text-sm font-semibold mb-2 text-foreground-secondary">
            {t("About this session")}
          </h3>
          {roster === null ? (
            <div className="prose prose-sm dark:prose-invert max-w-none text-foreground">
              <p>{session.description}</p>
            </div>
          ) : (
            <div
              className="prose prose-sm dark:prose-invert max-w-none text-foreground prose-p:text-foreground prose-p:leading-5 prose-li:leading-5"
              // SAFETY: the handler renders this from the host's Markdown with raw HTML escaped.
              dangerouslySetInnerHTML={{ __html: roster.descriptionHtml }}
            />
          )}
        </div>
      )}
      {roster !== null && roster.fields.some(([, values]) => values.length > 0) && (
        <dl className="mb-6 grid gap-2 text-sm">
          {roster.fields
            .filter(([, values]) => values.length > 0)
            .map(([name, values]) => (
              <div key={name}>
                <dt className="font-semibold text-foreground-secondary">{name}</dt>
                <dd className="text-foreground">{values.join(", ")}</dd>
              </div>
            ))}
        </dl>
      )}
    </>
  );
}

const CLOSE = "icon-btn icon-btn-clear size-11 shrink-0 justify-center";
const ON_COVER =
  " text-white hover:text-white hover:bg-white/15 drop-shadow-[0_1px_2px_rgba(0,0,0,0.7)]";

function CloseButton({ dialogId, onCover }: { dialogId: string; onCover: boolean }) {
  const { t } = useT();
  return (
    <button
      type="button"
      className={`${CLOSE}${onCover ? ON_COVER : ""}`}
      data-modal-close={dialogId}
      aria-label={t("Close")}
      onClick={(event) => event.currentTarget.closest("dialog")?.close()}
    >
      <Icon icon={xMarkMini} className="w-5 h-5" />
    </button>
  );
}

/** Django's `components/cover-heading.html`: the cover with the title printed on it. */
function CoverHeading({
  url,
  title,
  titleId,
  dialogId,
}: {
  url: string;
  title: string;
  titleId: string;
  dialogId: string;
}) {
  return (
    <div
      className="relative mx-1 mt-1 flex shrink-0 flex-col justify-end overflow-hidden rounded-xl bg-neutral-800 min-h-[max(min(13rem,30dvh,(100cqw_-_0.5rem)*9/16),100cqw/6)]"
      data-cover=""
    >
      <img
        src={url}
        alt=""
        width={640}
        height={360}
        className="absolute inset-0 size-full rounded-xl object-cover"
        data-morph="cover"
        data-cover-image=""
      />
      <div className="relative scrim-title rounded-b-xl ps-4 pt-16 pb-4 pe-14" data-morph="scrim">
        <h3
          id={titleId}
          className="w-fit wrap-anywhere text-pretty text-3xl font-bold leading-tight tracking-tight text-white print:text-lg"
          data-morph="cover-title"
        >
          {title}
        </h3>
      </div>
      <div className="absolute top-1 right-1 size-11" data-morph="close">
        <CloseButton dialogId={dialogId} onCover />
      </div>
    </div>
  );
}

function Body({
  session,
  roster,
  slug,
  covered,
}: {
  session: Session;
  roster: Roster | null;
  slug: string;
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
        <div className="flex items-center justify-between gap-3 mb-4 flex-wrap text-sm">
          <div className="flex items-center gap-3 min-w-0">
            <Avatar name={session.host} url={session.hostAvatar} size="size-9" />
            <div className="font-medium text-foreground">{session.host}</div>
          </div>
          {(session.takesEnrollment || session.enrolled > 0) && (
            <SessionRoster session={session} roster={roster} />
          )}
        </div>
        <Facts session={session} slug={slug} />
        <About session={session} roster={roster} />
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

/** Django's session modal: a native `<dialog class="modal">`, filled in as the roster arrives. */
export function SessionDialog({
  session,
  roster,
  slug,
  signedIn,
  onClose,
}: {
  session: Session | null;
  roster: Roster | null;
  slug: string;
  signedIn: boolean;
  onClose: () => void;
}) {
  const { t } = useT();
  const dialog = useRef<HTMLDialogElement>(null);
  const loaded = session !== null && roster?.sessionId === session.id ? roster : null;

  useEffect(() => {
    const element = dialog.current;
    if (element === null) {
      return;
    }
    if (session !== null && !element.open) {
      element.showModal();
      element.querySelector("[data-session-scroll]")?.scrollTo(0, 0);
    }
    if (session === null && element.open) {
      element.close();
    }
  }, [session]);

  if (session === null) {
    return <dialog ref={dialog} className="modal modal-capped max-w-200 w-[calc(100%-0.5rem)]" />;
  }
  const dialogId = `session-${session.id}`;
  const titleId = `${dialogId}-title`;
  const cover = session.coverUrl;
  return (
    <dialog
      ref={dialog}
      id={dialogId}
      className="modal modal-capped max-w-200 w-[calc(100%-0.5rem)]"
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          event.currentTarget.close();
        }
      }}
    >
      {cover === null ? (
        <>
          <div className="px-6 py-4 border-b border-border flex items-center justify-between shrink-0">
            <h3
              id={titleId}
              className="min-w-0 wrap-break-word text-lg font-semibold text-foreground"
              data-morph="title"
            >
              {session.title}
            </h3>
            <CloseButton dialogId={dialogId} onCover={false} />
          </div>
          <Body session={session} roster={loaded} slug={slug} covered={false} />
        </>
      ) : (
        <div
          className="@container flex-auto min-h-0 overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch] has-[>[data-session-body][hidden]]:flex-none"
          data-session-scroll=""
        >
          <CoverHeading url={cover} title={session.title} titleId={titleId} dialogId={dialogId} />
          <Body session={session} roster={loaded} slug={slug} covered />
        </div>
      )}
      {session.takesEnrollment && !signedIn && (
        <div
          className="modal-footer-lg px-6 pt-4 flex items-center justify-between gap-2 border-t border-border shrink-0 bg-bg-secondary"
          data-morph="footer"
          data-session-footer={session.id}
        >
          <div className="btn-strip-compact" />
          <div className="flex items-center gap-2">
            <a
              href={`/crowd/auth0/do/login?next=/event/${slug}/%3Fsession%3D${session.id}`}
              className="btn btn-primary text-sm"
            >
              <Icon icon={arrowRightOnRectangleMini} className="w-4 h-4" /> {t("Login to Enroll")}
            </a>
          </div>
        </div>
      )}
    </dialog>
  );
}
