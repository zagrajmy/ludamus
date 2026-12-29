import { router, usePage } from "@inertiajs/react";
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { useBookmarksVersion } from "../bookmarks";
import { AnonymousMode } from "../components/event/AnonymousMode";
import { CardGrid } from "../components/event/CardGrid";
import { DecorativeBlobs } from "../components/event/DecorativeBlobs";
import {
  applyParams,
  choicesOf,
  emptyFilters,
  type Filters,
  filtersUrl,
  isFilterParam,
  readFilters,
  sanitize,
  visibleSessions,
  writeFilters,
} from "../components/event/filtering";
import { ScheduleControls, type View } from "../components/event/Filters";
import { EventHero, type Hero } from "../components/event/Hero";
import { Ledger } from "../components/event/Ledger";
import { ReviewQueue, type ReviewQueueProps } from "../components/event/ReviewQueue";
import { RoomLanes } from "../components/event/RoomLanes";
import {
  type Day,
  type Roster,
  type Session,
  type TagField,
  viewerEnrolled,
} from "../components/event/schedule";
import { SessionDialog } from "../components/event/SessionDialog";
import { Icon } from "../components/Icon";
import {
  arrowLeftMini,
  checkCircleMini,
  funnelOutline,
  informationCircleMini,
  plusMini,
  plusOutline,
} from "../components/icons";
import { onDialogTraverse, pushParam } from "../dialog-history";
import { translator, useT } from "../i18n";
import { Shell, type ShellProps } from "../layouts/Shell";
import { mountScheduleNow } from "../schedule-now";
import { takeEarlySessionClick } from "../session-early";
import { closeSessionDialog, openSessionDialog } from "../session-morph";
import { Pressable } from "../tessera/Button";

type Props = {
  shell: ShellProps;
  hero: Hero;
  notices: string[];
  days: Day[];
  compact: boolean;
  tagFields: TagField[];
  hasEnrollableSessions: boolean;
  signedIn: boolean;
  anonymousCode: string | null;
  sessions: Session[];
  hiddenSession: Session | null;
  roster: Roster | null;
  reviewQueue: ReviewQueueProps | null;
  ownProposals: ReviewQueueProps | null;
  parleyRoom: string;
};

const EnrolledBanner = memo(function EnrolledBanner({
  sessions,
  onOpen,
}: {
  sessions: Session[];
  onOpen: (session: Session) => void;
}) {
  const { n } = useT();
  if (sessions.length === 0) {
    return null;
  }
  return (
    <div className="mb-6 bg-gradient-to-r from-coral-400 to-coral-500 rounded-2xl p-[2px] print:hidden">
      <div className="rounded-2xl p-5 bg-bg-secondary">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4">
          <div className="w-12 h-12 bg-coral-100 dark:bg-coral-900/30 rounded-xl flex items-center justify-center shrink-0">
            <Icon icon={checkCircleMini} className="w-6 h-6 text-coral-600 dark:text-coral-400" />
          </div>
          <div className="flex-1">
            <h3 className="font-semibold text-foreground">
              {n(
                "You're signed up for %(counter)s session!",
                "You're signed up for %(counter)s sessions!",
                sessions.length,
                { counter: sessions.length },
              )}
            </h3>
            <ul className="text-sm text-foreground-muted">
              {sessions.map((session) => (
                <li key={session.id}>
                  <a
                    href={`?session=${session.id}`}
                    className="font-medium text-foreground underline decoration-dashed decoration-foreground-muted underline-offset-2 hover:decoration-solid"
                    aria-haspopup="dialog"
                    aria-controls={`session-${session.id}`}
                    onClick={(event) => {
                      event.preventDefault();
                      onOpen(session);
                    }}
                  >
                    {session.title}
                  </a>
                  {` · ${session.dateLabel} · `}
                  <span className="tabular-nums">{session.hoursLabel}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
});

const searchOf = (url: string) => url.slice(url.indexOf("?") + 1 || url.length);

const URL_SYNC_DEBOUNCE_MS = 300;
const NO_MATCHES = new Set<number>();

const viewOf = (search: string): View =>
  new URLSearchParams(search).get("view") === "rooms" ? "rooms" : "list";

const EDITING_TAGS = new Set(["INPUT", "SELECT", "TEXTAREA"]);

function usePrintShortcut(printUrl: string) {
  useEffect(() => {
    const onKeydown = (event: KeyboardEvent) => {
      const combo = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "p";
      if (!combo || event.altKey || event.shiftKey) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target && (target.isContentEditable || EDITING_TAGS.has(target.tagName))) return;
      event.preventDefault();
      globalThis.location.assign(printUrl);
    };
    document.addEventListener("keydown", onKeydown);
    return () => document.removeEventListener("keydown", onKeydown);
  }, [printUrl]);
}

function ProposeCta({ slug }: { slug: string }) {
  const { t } = useT();
  const [question, invitation] = t(
    'Got a game you\'re dying to play? <br class="max-xl:hidden" /> Propose your own session and find players!',
  ).split(/<br[^>]*>/);
  return (
    <div className="mt-12 text-center print:hidden">
      <div className="inline-flex flex-col items-center p-8 rounded-3xl border border-border bg-linear-135 from-bg-tertiary to-bg-secondary xl:w-[512px] xl:px-16">
        <div className="w-16 h-16 bg-coral-100 dark:bg-coral-900/30 rounded-2xl flex items-center justify-center mb-4 rotate-3">
          <Icon icon={plusOutline} className="w-8 h-8 text-coral-500" />
        </div>
        <h3 className="text-xl font-bold mb-2 text-foreground">{t("Want to host a session?")}</h3>
        <p className="mb-4 max-w-md text-foreground-muted">
          {question?.trim()} <br className="max-xl:hidden" /> {invitation?.trim()}
        </p>
        <a href={`/event/${slug}/session/propose/`} className="btn btn-primary text-base">
          {t("Propose a session")}
        </a>
      </div>
    </div>
  );
}

export default function Event({
  shell,
  hero,
  notices,
  days,
  compact,
  tagFields,
  hasEnrollableSessions,
  signedIn,
  anonymousCode,
  sessions,
  hiddenSession,
  roster,
  reviewQueue,
  ownProposals,
  parleyRoom,
}: Props) {
  const { t } = useMemo(() => translator(shell.locale), [shell.locale]);
  const page = usePage<Props>();
  const initialSearch = searchOf(page.url);
  const choices = useMemo(
    () => choicesOf(sessions, tagFields, t("all rooms")),
    [sessions, tagFields, t],
  );
  const [filters, setRawFilters] = useState<Filters>(() =>
    sanitize(readFilters(initialSearch), choices),
  );
  const setFilters = (update: (current: Filters) => Filters) =>
    setRawFilters((current) => sanitize(update(current), choices));
  const [view, setView] = useState<View>(() => viewOf(initialSearch));
  const shownView = useDeferredValue(view);
  const [selected, setSelected] = useState<Session | null>(
    () => hiddenSession ?? sessions.find((session) => session.id === roster?.sessionId) ?? null,
  );
  const [dialogs, setDialogs] = useState<{ session: Session; generation: number }[]>(() =>
    selected === null ? [] : [{ session: selected, generation: 0 }],
  );
  const dialogNodes = useRef(new Map<number, HTMLDialogElement>());
  const rosterSession = useRef(roster?.sessionId ?? null);
  useEffect(() => {
    rosterSession.current = roster?.sessionId ?? null;
  }, [roster]);
  const [endedSince, setEndedSince] = useState<ReadonlySet<number>>(() => new Set());
  const bookmarksVersion = useBookmarksVersion(filters.status === "my-bookmarked");
  const visible = useMemo(() => {
    const matches = visibleSessions(sessions, filters, endedSince);
    return matches.size > 0 ? matches : NO_MATCHES;
  }, [sessions, filters, endedSince, bookmarksVersion]);

  const nowLabel = t("Now");
  useEffect(() => {
    if (!compact) return undefined;
    const readEnded = () => {
      const ids = [...document.querySelectorAll<HTMLElement>(".session[data-ended]")].map(
        (element) => Number(element.dataset.sessionId),
      );
      setEndedSince((current) =>
        ids.every((id) => current.has(id)) ? current : new Set([...current, ...ids]),
      );
    };
    document.addEventListener("schedule:ended", readEnded);
    const stop = mountScheduleNow(nowLabel);
    return () => {
      document.removeEventListener("schedule:ended", readEnded);
      stop();
    };
  }, [compact, nowLabel]);
  usePrintShortcut(hero.printUrl);
  useEffect(() => {
    document.dispatchEvent(new CustomEvent("schedule:filtered"));
  }, [visible, shownView]);

  useEffect(() => {
    const timer = setTimeout(() => writeFilters(filters), URL_SYNC_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [filters]);

  const closeSession = useCallback(() => {
    setSelected(null);
    pushParam("session", null);
  }, []);

  useEffect(() => {
    const restore = () => {
      setRawFilters(sanitize(readFilters(globalThis.location.search), choices));
      setView(viewOf(globalThis.location.search));
    };
    const applyLink = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        !(event.target instanceof Element)
      ) {
        return;
      }
      const link = event.target.closest<HTMLAnchorElement>("a[href]");
      if (!link) {
        return;
      }
      const url = new URL(link.href);
      const names = [...url.searchParams.keys()];
      if (
        url.origin !== globalThis.location.origin ||
        url.pathname !== globalThis.location.pathname ||
        names.length === 0 ||
        names.some((name) => !isFilterParam(name, tagFields))
      ) {
        return;
      }
      event.preventDefault();
      setRawFilters((current) => sanitize(applyParams(current, url.searchParams), choices));
      if (link.closest("dialog")) {
        closeSession();
      }
      const target = url.hash.slice(1);
      if (target !== "") {
        document.getElementById(target)?.scrollIntoView();
      }
    };
    globalThis.addEventListener("popstate", restore);
    document.addEventListener("click", applyLink);
    return () => {
      globalThis.removeEventListener("popstate", restore);
      document.removeEventListener("click", applyLink);
    };
  }, [choices, tagFields, closeSession]);

  const openSession = useCallback((session: Session) => {
    const drawn = dialogNodes.current.get(session.id);
    flushSync(() =>
      setDialogs((current) => {
        const known = current.find((entry) => entry.session.id === session.id);
        if (known === undefined) {
          return [...current, { session, generation: 0 }];
        }
        const generation = drawn?.isConnected === false ? known.generation + 1 : known.generation;
        return current.map((entry) => (entry === known ? { session, generation } : entry));
      }),
    );
    const named = () =>
      new URLSearchParams(globalThis.location.search).get("session") === String(session.id);
    const present = () =>
      openSessionDialog(
        session.id,
        dialogNodes.current.get(session.id) ?? null,
        () => flushSync(() => setSelected(session)),
        () => {
          if (named()) {
            pushParam("session", null);
          }
        },
      );
    pushParam("session", String(session.id));
    const data = Object.fromEntries(new URLSearchParams(globalThis.location.search));
    const drawnAlready = rosterSession.current === session.id;
    if (drawnAlready) {
      present();
    }
    router.reload({
      data: { ...data, session: String(session.id) },
      only: ["roster"],
      replace: true,
      onFinish: () => {
        if (!drawnAlready && named()) {
          present();
        }
      },
    });
  }, []);

  useEffect(() => {
    const id = takeEarlySessionClick();
    const session = sessions.find((candidate) => candidate.id === id);
    if (session !== undefined) queueMicrotask(() => openSession(session));
  }, []);

  useEffect(
    () =>
      onDialogTraverse("session", () => {
        const named = new URLSearchParams(globalThis.location.search).get("session");
        for (const [id, dialog] of dialogNodes.current) {
          if (dialog.open && String(id) !== named) closeSessionDialog(dialog);
        }
        const session = [...sessions, ...(hiddenSession === null ? [] : [hiddenSession])].find(
          (candidate) => String(candidate.id) === named,
        );
        if (session === undefined) {
          setSelected(null);
        } else {
          openSession(session);
        }
      }),
    [openSession, sessions, hiddenSession],
  );

  useEffect(() => {
    const saved = (event: Event) => {
      const id = String((event as CustomEvent<{ id?: number }>).detail?.id ?? "");
      const dialog = document.getElementById(`session-${id}`);
      if (!(dialog instanceof HTMLDialogElement)) return;
      const finish = () => {
        dialogNodes.current.delete(Number(id));
        setDialogs((current) => current.filter((entry) => String(entry.session.id) !== id));
        router.reload({
          headers: { "hx-request": "true" },
          only: ["sessions", "days", "tagFields", "ownProposals", "reviewQueue"],
        });
      };
      if (!dialog.open) {
        finish();
        return;
      }
      dialog.addEventListener("close", finish, { once: true });
      closeSessionDialog(dialog);
    };
    document.body.addEventListener("session-saved", saved);
    return () => document.body.removeEventListener("session-saved", saved);
  }, []);

  const switchView = (next: View) => {
    setView(next);
    const url = filtersUrl(filters, globalThis.location.href);
    if (next === "rooms") {
      url.searchParams.set("view", "rooms");
    } else {
      url.searchParams.delete("view");
    }
    globalThis.history.pushState(globalThis.history.state, "", url);
  };

  const enrolled = useMemo(() => sessions.filter(viewerEnrolled), [sessions]);
  const listing = compact && shownView === "list" && sessions.length > 0;
  const [keepLedger, setKeepLedger] = useState(listing && visible.size > 0);
  if (keepLedger !== listing && (!listing || visible.size > 0)) {
    setKeepLedger(listing);
  }
  const eventUrl = `${shell.links.sphereHome}event/${hero.slug}/`;
  const layout = useMemo(() => {
    if (!compact) {
      return (
        <CardGrid
          sessions={sessions}
          days={days}
          visible={visible}
          slug={hero.slug}
          isProposalActive={hero.isProposalActive}
          isLive={hero.pills.some((pill) => pill.tone === "live")}
          onOpen={openSession}
        />
      );
    }
    if (shownView === "rooms") {
      return <RoomLanes sessions={sessions} days={days} visible={visible} onOpen={openSession} />;
    }
    return <Ledger sessions={sessions} days={days} visible={visible} onOpen={openSession} />;
  }, [
    compact,
    shownView,
    sessions,
    days,
    visible,
    hero.slug,
    hero.isProposalActive,
    hero.pills,
    openSession,
  ]);

  return (
    <Shell
      shell={shell}
      parleyRoom={parleyRoom}
      main="grow flex flex-col max-w-7xl mx-auto px-4 md:px-6 lg:px-8 py-6 w-full mb-8 max-sm:pt-0"
    >
      <DecorativeBlobs />
      <EventHero
        hero={hero}
        sessionCount={sessions.length}
        hasEnrollableSessions={hasEnrollableSessions}
      />
      {notices.map((notice) => (
        <p key={notice} className="mb-3 flex gap-1.5 text-sm text-info-text print:hidden">
          <Icon icon={informationCircleMini} className="size-4 mt-0.5" />
          <span>{notice}</span>
        </p>
      ))}
      {signedIn && <EnrolledBanner sessions={enrolled} onOpen={openSession} />}
      {anonymousCode !== null && <AnonymousMode code={anonymousCode} />}
      <div id="schedule-region" className="scroll-mt-24">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-3">
            <h2 className="text-xl font-bold text-foreground">{t("Sessions")}</h2>
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-base translate-y-[.5px] font-semibold bg-coral-100 dark:bg-coral-900/30 text-coral-700 dark:text-coral-400">
              {sessions.length}
            </span>
          </div>
          {hero.isProposalActive && (
            <a
              href={`/event/${hero.slug}/session/propose/`}
              className="btn btn-primary text-sm print:hidden"
            >
              <Icon icon={plusMini} className="w-4 h-4" /> {t("Propose Session")}
            </a>
          )}
        </div>
        {sessions.length > 0 && (
          <ScheduleControls
            filters={filters}
            setFilters={setFilters}
            choices={choices}
            tagFields={tagFields}
            hasEnrollableSessions={hasEnrollableSessions}
            bookmarkable={signedIn && compact}
            view={compact ? view : null}
            onView={switchView}
            slug={hero.slug}
          />
        )}
        {sessions.length > 0 && visible.size === 0 && (
          <div className="text-center py-12 px-4 text-foreground-muted">
            <Icon icon={funnelOutline} className="w-8 h-8 mx-auto mb-2" />
            <p className="font-medium">{t("No sessions match your filters")}</p>
            <Pressable
              className="text-sm mt-2 font-semibold text-primary cursor-pointer"
              onClick={() => setFilters(() => emptyFilters)}
            >
              {t("Clear all filters")}
            </Pressable>
          </div>
        )}
        {(visible.size > 0 || (listing && keepLedger)) && layout}
      </div>
      {ownProposals !== null && <ReviewQueue queue={ownProposals} />}
      {hero.isProposalActive && <ProposeCta slug={hero.slug} />}
      {reviewQueue !== null && <ReviewQueue queue={reviewQueue} />}
      {dialogs.map(({ session, generation }) => (
        <div key={`${session.id}-${generation}`} className="contents">
          <SessionDialog
            session={session}
            open={selected?.id === session.id}
            roster={roster}
            slug={hero.slug}
            signedIn={signedIn}
            anonymous={anonymousCode !== null}
            takingPart={hero.rosterWording === "taking-part"}
            onClose={closeSession}
            nodeRef={(node) => {
              if (node !== null) dialogNodes.current.set(session.id, node);
            }}
          />
        </div>
      ))}
      {!hero.isUnlisted && (
        <div className="mt-8 print:hidden">
          <a href="/" className="btn btn-secondary">
            <Icon icon={arrowLeftMini} className="w-4 h-4" /> {t("Back to Events")}
          </a>
        </div>
      )}
      <p className="mt-6 text-xs text-foreground-muted print:hidden">
        <a
          href={`/report/?url=${encodeURIComponent(eventUrl)}`}
          rel="nofollow"
          className="underline decoration-foreground-muted/50 hover:text-primary"
        >
          {t("Report this event")}
        </a>
      </p>
      <a href={hero.printUrl} hidden>
        {t("Print-ready schedule")}
      </a>
      <p className="hidden print:block mt-8 text-xs text-foreground-muted" aria-hidden="true">
        {t("A print-ready schedule is available at:")} <strong>{`${eventUrl}print/`}</strong>
      </p>
    </Shell>
  );
}
