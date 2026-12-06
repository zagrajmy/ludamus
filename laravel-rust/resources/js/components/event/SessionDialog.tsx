import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";

import type { Face, Roster, Session } from "./schedule";

import { useT } from "../../i18n";
import { Avatar } from "../Avatar";
import { Icon } from "../Icon";
import { calendarDaysMini, clockMini, mapPinMini, userPlusMini, xMarkMini } from "../icons";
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

/** The session details dialog: what the row printed, then the roster and rendered description once they arrive. */
export function SessionDialog({
  session,
  roster,
  slug,
  onClose,
}: {
  session: Session | null;
  roster: Roster | null;
  slug: string;
  onClose: () => void;
}) {
  const { t } = useT();
  const loaded = session !== null && roster?.sessionId === session.id ? roster : null;
  const sessionUrl =
    session === null || typeof window === "undefined"
      ? ""
      : `${window.location.origin}/event/${slug}/?session=${session.id}`;
  return (
    <Dialog
      open={session !== null}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
    >
      <DialogBackdrop className="fixed inset-0 z-50 bg-background/50 backdrop-blur-sm" />
      {session !== null && (
        <DialogContent className="fixed inset-0 z-50 m-auto flex h-fit max-h-[calc(100dvh-2rem)] w-[calc(100%-0.5rem)] max-w-200 flex-col overflow-hidden rounded-2xl border border-border bg-bg-secondary shadow-lg">
          <div className="px-6 py-4 border-b border-border flex items-center justify-between shrink-0">
            <DialogTitle className="min-w-0 wrap-break-word text-lg font-semibold text-foreground">
              {session.title}
            </DialogTitle>
            <DialogClose
              className="icon-btn icon-btn-clear size-11 shrink-0 justify-center"
              aria-label={t("Close")}
            >
              <Icon icon={xMarkMini} className="size-5" />
            </DialogClose>
          </div>
          <div className="flex-auto min-h-0 overflow-y-auto">
            <div className="px-6 py-4 text-foreground">
              <div className="flex items-center justify-between gap-3 mb-4 flex-wrap text-sm">
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar name={session.host} url={session.hostAvatar} size="size-9" />
                  <div className="font-medium text-foreground">{session.host}</div>
                </div>
                {(session.takesEnrollment || session.enrolled > 0) && (
                  <SessionRoster session={session} roster={loaded} />
                )}
              </div>
              <Facts session={session} slug={slug} />
              <About session={session} roster={loaded} />
              <p className="mt-6 text-xs text-foreground-muted">
                <a
                  href={loaded?.reportUrl ?? `/report/?url=${encodeURIComponent(sessionUrl)}`}
                  rel="nofollow"
                  className="underline decoration-foreground-muted/50 hover:text-primary"
                >
                  {t("Report this session")}
                </a>
              </p>
            </div>
          </div>
          {session.takesEnrollment && (
            <div className="modal-footer-lg px-6 pt-4 flex items-center justify-end gap-2 border-t border-border shrink-0 bg-bg-secondary">
              <a
                href={`/crowd/auth0/do/login?next=/event/${slug}/%3Fsession%3D${session.id}`}
                className="btn btn-primary text-sm"
              >
                <Icon icon={userPlusMini} className="w-4 h-4" /> {t("Login to Enroll")}
              </a>
            </div>
          )}
        </DialogContent>
      )}
    </Dialog>
  );
}
