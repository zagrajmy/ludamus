import { router, usePage } from "@inertiajs/react";
import { useEffect, useMemo, useRef, useState } from "react";

import { CardGrid } from "../components/event/CardGrid";
import { ScheduleControls, type View } from "../components/event/Filters";
import { EventHero, type Hero } from "../components/event/Hero";
import { Ledger } from "../components/event/Ledger";
import { RoomLanes } from "../components/event/RoomLanes";
import {
  type Day,
  type Filters,
  readFilters,
  type Roster,
  type Session,
  type TagField,
  visibleSessions,
  writeFilters,
} from "../components/event/schedule";
import { SessionDialog } from "../components/event/SessionDialog";
import { Icon } from "../components/Icon";
import {
  arrowLeftMini,
  funnelOutline,
  informationCircleMini,
  plusMini,
  plusOutline,
} from "../components/icons";
import { translator, useT } from "../i18n";
import { Shell, type ShellProps } from "../layouts/Shell";

type Props = {
  shell: ShellProps;
  hero: Hero;
  notices: string[];
  days: Day[];
  compact: boolean;
  tagFields: TagField[];
  hasEnrollableSessions: boolean;
  sessions: Session[];
  roster: Roster | null;
};

const searchOf = (url: string) => url.slice(url.indexOf("?") + 1 || url.length);

/** Set or drop one query parameter in the address bar without a navigation. */
function replaceParam(name: string, value: string | null) {
  const url = new URL(globalThis.location.href);
  if (value === null) {
    url.searchParams.delete(name);
  } else {
    url.searchParams.set(name, value);
  }
  globalThis.history.replaceState(globalThis.history.state, "", url);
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
  sessions,
  roster,
}: Props) {
  const { t } = translator(shell.locale);
  const page = usePage<Props>();
  const initialSearch = searchOf(page.url);
  const [filters, setFilters] = useState<Filters>(() => readFilters(initialSearch));
  const [panelOpen, setPanelOpen] = useState(false);
  const [view, setView] = useState<View>(() =>
    new URLSearchParams(initialSearch).get("view") === "rooms" ? "rooms" : "list",
  );
  const [selected, setSelected] = useState<Session | null>(
    () => sessions.find((session) => session.id === roster?.sessionId) ?? null,
  );
  const mounted = useRef(false);
  const visible = useMemo(
    () => visibleSessions(sessions, filters, days),
    [sessions, filters, days],
  );

  useEffect(() => {
    if (mounted.current) {
      writeFilters(filters);
    }
    mounted.current = true;
  }, [filters]);

  const openSession = (session: Session) => {
    setSelected(session);
    const data = Object.fromEntries(new URLSearchParams(globalThis.location.search));
    router.reload({
      data: { ...data, session: String(session.id) },
      only: ["roster"],
      replace: true,
    });
  };

  const closeSession = () => {
    setSelected(null);
    replaceParam("session", null);
  };

  const switchView = (next: View) => {
    setView(next);
    replaceParam("view", next === "rooms" ? "rooms" : null);
  };

  const eventUrl = `${shell.links.sphereHome}event/${hero.slug}/`;
  const layout = (() => {
    if (!compact) {
      return (
        <CardGrid
          sessions={sessions}
          days={days}
          visible={visible}
          slug={hero.slug}
          isProposalActive={hero.isProposalActive}
          onOpen={openSession}
        />
      );
    }
    if (view === "rooms") {
      return <RoomLanes sessions={sessions} days={days} visible={visible} onOpen={openSession} />;
    }
    return <Ledger sessions={sessions} days={days} visible={visible} onOpen={openSession} />;
  })();

  return (
    <Shell
      shell={shell}
      main="grow flex flex-col max-w-7xl mx-auto px-4 md:px-6 lg:px-8 py-6 w-full mb-8 max-sm:pt-0"
    >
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
            open={panelOpen}
            setOpen={setPanelOpen}
            sessions={sessions}
            days={days}
            tagFields={tagFields}
            hasEnrollableSessions={hasEnrollableSessions}
            view={compact ? view : null}
            onView={switchView}
            slug={hero.slug}
          />
        )}
        {sessions.length > 0 && visible.size === 0 && (
          <div className="text-center py-12 px-4 text-foreground-muted">
            <Icon icon={funnelOutline} className="w-10 h-10 mx-auto mb-3 opacity-60" />
            <p className="font-medium">{t("No sessions match your filters")}</p>
            <button
              type="button"
              className="text-sm mt-2 font-semibold text-primary cursor-pointer"
              onClick={() => setFilters(readFilters(""))}
            >
              {t("Clear all filters")}
            </button>
          </div>
        )}
        {layout}
      </div>
      {hero.isProposalActive && <ProposeCta slug={hero.slug} />}
      <SessionDialog session={selected} roster={roster} slug={hero.slug} onClose={closeSession} />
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
