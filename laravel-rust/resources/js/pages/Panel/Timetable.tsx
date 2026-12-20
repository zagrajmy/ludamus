import { router, usePage } from "@inertiajs/react";
import { useCallback, useEffect, useRef, useState } from "react";

import type { TimetableConflict as Conflict } from "../../generated/TimetableConflict";
import type { TimetableFilters as Filters } from "../../generated/TimetableFilters";
import type { TimetableGrid as GridData } from "../../generated/TimetableGrid";
import type { TimetableSessionDetail as Detail } from "../../generated/TimetableSessionDetail";
import type { TimetableSessionList as SessionList } from "../../generated/TimetableSessionList";
import type { Translate } from "../../i18n";
import type { ShellProps } from "../../layouts/Shell";

import { Icon } from "../../components/Icon";
import {
  clockOutline,
  documentTextOutline,
  printerOutline,
  shieldExclamationOutline,
  usersOutline,
} from "../../components/icons";
import { Grid } from "../../components/timetable/Grid";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout, TabShell } from "../../layouts/Panel";
import { Button } from "../../tessera/Button";
import { ConfirmDialog } from "../../tessera/Dialog";
import { MultiselectFilter } from "../../tessera/MultiselectFilter";
import { gridChanged, install, paneChanged } from "../../timetable-grid";
import { timetableTabs } from "../../timetable-tabs";

const DURATION_CHIPS = [30, 60, 90];
const SEARCH_DELAY_MS = 300;

type ListQuery = { search: string; category: number | null; maxDuration: number | null };
type Pending = { message: string; action: string | null; run: () => void };

/** The page's own query string, with some keys replaced (`null` drops one). */
function withQuery(base: string, search: string, changes: Record<string, string | null>) {
  const params = new URLSearchParams(search);
  for (const [key, value] of Object.entries(changes)) {
    params.delete(key);
    if (value !== null) params.append(key, value);
  }
  const query = params.toString();
  return query === "" ? base : `${base}?${query}`;
}

const currentSearch = () => (typeof window === "undefined" ? "" : window.location.search);

/** The query for a link drawn during render: the server has no `window`, so it reads the page's address. */
function useSearch(): string {
  const { url } = usePage();
  if (typeof window !== "undefined") {
    return window.location.search;
  }
  const at = url.indexOf("?");
  return at === -1 ? "" : url.slice(at);
}

async function getJson<T>(url: string): Promise<T | null> {
  try {
    const response = await fetch(url, {
      credentials: "same-origin",
      headers: { Accept: "application/json" },
    });
    return response.ok ? ((await response.json()) as T) : null;
  } catch (error) {
    console.warn("Timetable: the request did not reach the server.", error);
    return null;
  }
}

function changed() {
  document.body.dispatchEvent(new CustomEvent("timetableChanged"));
}

function ConflictPanel({
  conflicts,
  t,
  n,
  onOpen,
}: {
  conflicts: Conflict[];
  t: Translate["t"];
  n: Translate["n"];
  onOpen: (id: number) => void;
}) {
  const count = n("%(count)s conflict", "%(count)s conflicts", conflicts.length, {
    count: conflicts.length,
  });
  return (
    <>
      <summary className="cursor-pointer text-sm font-medium text-foreground-secondary flex items-center gap-2">
        {conflicts.length > 0 ? (
          <>
            <span className="text-danger">⚠</span>
            <span>{count}</span>
          </>
        ) : (
          <>
            <span className="text-success">✓</span>
            <span>{t("All clear")}</span>
          </>
        )}
      </summary>
      <div id="conflict-panel" className="mt-2" role="region" aria-label={t("Conflicts")}>
        {conflicts.length === 0 ? (
          <div className="flex items-center gap-2 text-success">
            <span className="text-lg">✓</span>
            <span className="text-sm font-medium">{t("All clear")}</span>
          </div>
        ) : (
          <>
            <div className="font-medium text-sm text-danger mb-2">{count}</div>
            <div className="space-y-2">
              {conflicts.map((conflict, index) => {
                const error = conflict.kind !== "capacity_exceeded";
                return (
                  <div
                    // NOTE: one session can clash twice with the same other one.
                    // oxlint-disable-next-line react/no-array-index-key
                    key={index}
                    className={`border rounded-lg p-2 ${error ? "border-danger bg-danger-bg" : "border-warning bg-warning-bg"}`}
                  >
                    <div className="flex items-start gap-1">
                      <span className="text-xs mt-0.5">{error ? "⚠" : "!"}</span>
                      <div className="flex-1 min-w-0">
                        <div
                          className={`text-xs font-medium truncate ${error ? "text-danger-text" : "text-warning-text"}`}
                        >
                          {conflict.subjectTitle}
                        </div>
                        <div className={`text-xs mt-0.5 ${error ? "text-danger" : "text-warning"}`}>
                          {conflictText(conflict, t, n)}
                        </div>
                        {conflict.track !== null && (
                          <div className="text-xs text-foreground-muted mt-0.5">
                            {t("Track:")} {conflict.track}
                            {conflict.managers.length > 0 && (
                              <>
                                {" "}
                                ({t("managed by:")}{" "}
                                <span data-ph-mask>{conflict.managers.join(", ")}</span>)
                              </>
                            )}
                          </div>
                        )}
                        <button
                          type="button"
                          className={`mt-1 text-xs underline ${error ? "text-danger hover:text-danger-text" : "text-warning hover:text-warning-text"}`}
                          onClick={() => onOpen(conflict.subjectId)}
                        >
                          {t("Show session")}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </>
  );
}

/** The clash in words, as Django's conflict panel and problems page word it. */
export function conflictText(conflict: Conflict, t: Translate["t"], n: Translate["n"]) {
  if (conflict.kind === "space_overlap") {
    return t("Room occupied by: %(title)s", { title: conflict.otherTitle });
  }
  if (conflict.kind === "capacity_exceeded") {
    return n(
      "Room fits %(capacity)s person, session requires %(limit)s",
      "Room fits %(capacity)s people, session requires %(limit)s",
      conflict.capacity,
      { capacity: conflict.capacity, limit: conflict.limit },
    );
  }
  return t("%(name)s facilitates simultaneously: %(title)s", {
    name: conflict.facilitator,
    title: conflict.otherTitle,
  });
}

function Chips({
  filters,
  query,
  setQuery,
  t,
}: {
  filters: Filters;
  query: ListQuery;
  setQuery: (query: ListQuery) => void;
  t: Translate["t"];
}) {
  const chip = (active: boolean, on: string) =>
    `px-2 py-0.5 rounded-full text-xs cursor-pointer ${active ? on : "bg-bg-tertiary text-foreground-secondary hover:bg-bg-tertiary/70"}`;
  return (
    <div id="filter-chips" className="flex items-center gap-4 flex-wrap">
      {filters.categories.length > 0 && (
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-xs text-foreground-muted mr-1">{t("Category:")}</span>
          <button
            type="button"
            className={chip(query.category === null, "bg-primary text-white")}
            onClick={() => setQuery({ ...query, category: null })}
          >
            {t("All")}
          </button>
          {filters.categories.map((category) => (
            <button
              type="button"
              key={category.id}
              className={chip(query.category === category.id, "bg-primary text-white")}
              onClick={() => setQuery({ ...query, category: category.id })}
            >
              {category.name}
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1">
        <span className="text-xs text-foreground-muted mr-1">{t("Duration:")}</span>
        <button
          type="button"
          className={chip(query.maxDuration === null, "bg-secondary text-background")}
          onClick={() => setQuery({ ...query, maxDuration: null })}
        >
          {t("Any")}
        </button>
        {DURATION_CHIPS.map((minutes) => (
          <button
            type="button"
            key={minutes}
            className={chip(query.maxDuration === minutes, "bg-secondary text-background")}
            onClick={() => setQuery({ ...query, maxDuration: minutes })}
          >
            ≤{minutes} min
          </button>
        ))}
      </div>
    </div>
  );
}

function FilterBar({
  filters,
  grid,
  base,
  t,
  chips,
}: {
  filters: Filters;
  grid: GridData;
  base: string;
  t: Translate["t"];
  chips: React.ReactNode;
}) {
  const search = useSearch();
  const submit = (event: React.ChangeEvent<HTMLSelectElement>) =>
    event.currentTarget.form?.requestSubmit();
  const print = filters.printUrl;
  return (
    <div id="filter-bar" className="mb-4 flex items-center gap-4 flex-wrap">
      <form
        method="get"
        action={`${base}/`}
        className="grid w-full grid-cols-[auto_1fr] items-center gap-2 sm:flex sm:w-auto sm:flex-nowrap"
      >
        {filters.roomPage > 1 && <input type="hidden" name="room_page" value={filters.roomPage} />}
        {filters.tracks.length > 0 && (
          <>
            <label htmlFor="timetable-track" className="text-sm text-foreground-muted">
              {t("Track:")}
            </label>
            <select
              id="timetable-track"
              name="track"
              className="select h-9 sm:w-44"
              defaultValue={filters.track ?? ""}
              onChange={submit}
            >
              <option value="">{t("All tracks")}</option>
              {filters.tracks.map((track) => (
                <option key={track.id} value={track.id}>
                  {track.managed ? "★ " : ""}
                  {track.name}
                </option>
              ))}
            </select>
          </>
        )}
        {grid.dates.length > 1 && (
          <>
            <label
              htmlFor="timetable-date"
              className={`text-sm text-foreground-muted ${filters.tracks.length > 0 ? "sm:ml-2" : ""}`}
            >
              {t("Day:")}
            </label>
            <select
              id="timetable-date"
              name="date"
              className="select h-9 sm:w-40"
              defaultValue={grid.date}
              onChange={submit}
            >
              <option value="all">{t("All")}</option>
              {grid.dates.map((day) => (
                <option key={day.value} value={day.value}>
                  {day.label}
                </option>
              ))}
            </select>
          </>
        )}
        {filters.spaces.length > 1 && (
          <MultiselectFilter
            id="timetable-space"
            name="space"
            label={t("Rooms")}
            searchLabel={t("Search rooms")}
            options={filters.spaces}
            picked={filters.pickedSpaces}
            clearUrl={withQuery(`${base}/`, search, { space: null })}
            t={t}
          />
        )}
        <MultiselectFilter
          id="timetable-facilitator"
          name="facilitator"
          label={t("Facilitators")}
          searchLabel={t("Search facilitators")}
          options={filters.facilitators}
          picked={filters.pickedFacilitators}
          clearUrl={withQuery(`${base}/`, search, { facilitator: null })}
          searchUrl={`${base}/parts/facilitators/`}
          t={t}
        />
      </form>
      {chips}
      <div className="flex items-center gap-2 flex-wrap ml-auto">
        <a
          href={print}
          target="_blank"
          rel="noopener"
          className="filter-toggle inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-semibold border border-border whitespace-nowrap cursor-pointer bg-bg-secondary text-foreground-muted"
        >
          <Icon icon={printerOutline} className="size-4" />
          <span className="hidden sm:inline">{t("Print")}</span>
        </a>
      </div>
    </div>
  );
}

function BrowsePane({
  list,
  query,
  setQuery,
  t,
  n,
  onOpen,
}: {
  list: SessionList | null;
  query: ListQuery;
  setQuery: (query: ListQuery) => void;
  t: Translate["t"];
  n: Translate["n"];
  onOpen: (id: number) => void;
}) {
  const [typed, setTyped] = useState(query.search);
  useEffect(() => {
    if (typed === query.search) return undefined;
    const timer = setTimeout(() => setQuery({ ...query, search: typed }), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [typed, query, setQuery]);
  return (
    <div id="left-pane" className="card w-full lg:w-72 flex-none p-3 flex flex-col gap-2">
      <div className="font-medium text-sm text-foreground-secondary">{t("Sessions to assign")}</div>
      <input
        type="text"
        name="search"
        value={typed}
        aria-label={t("Search sessions")}
        placeholder={t("Search…")}
        onChange={(event) => setTyped(event.currentTarget.value)}
        className="w-full text-sm border border-border rounded-lg px-2 py-1 focus:outline-none focus:ring-2 focus:ring-primary"
      />
      <div id="session-list" role="region" aria-live="polite" aria-label={t("Sessions to assign")}>
        {list === null ? (
          <div className="text-xs text-foreground-muted">{t("Loading…")}</div>
        ) : (
          <SessionCards list={list} t={t} n={n} onOpen={onOpen} />
        )}
      </div>
    </div>
  );
}

function SessionCards({
  list,
  t,
  n,
  onOpen,
}: {
  list: SessionList;
  t: Translate["t"];
  n: Translate["n"];
  onOpen: (id: number) => void;
}) {
  return (
    <>
      <div className="text-xs text-foreground-muted mb-2">
        {list.hasMore
          ? t("Showing first %(limit)s — narrow with search or filters", { limit: list.limit })
          : n("%(count)s session", "%(count)s sessions", list.sessions.length, {
              count: list.sessions.length,
            })}
      </div>
      {list.sessions.length === 0 ? (
        <div className="text-center py-8 text-neutral-400">
          <p className="text-sm">{t("No unassigned sessions.")}</p>
        </div>
      ) : (
        <div className="space-y-2">
          {list.sessions.map((session) => (
            <button
              type="button"
              key={session.id}
              className="card p-3 cursor-pointer transition block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              draggable
              data-session-pk={session.id}
              data-duration={session.minutes}
              data-participants-limit={session.participantsLimit}
              onClick={() => onOpen(session.id)}
            >
              <span className="block text-sm font-medium text-foreground truncate">
                {session.title}
              </span>
              <span className="block text-xs text-foreground-secondary truncate">
                {session.facilitator}
              </span>
              <span className="flex items-center gap-2 mt-1">
                <span className="text-xs text-foreground-muted">{session.minutes} min</span>
                {session.participantsLimit > 0 && (
                  <>
                    <span className="text-xs text-neutral-400">·</span>
                    <span className="text-xs text-foreground-muted">
                      {n("%(counter)s seat", "%(counter)s seats", session.participantsLimit, {
                        counter: session.participantsLimit,
                      })}
                    </span>
                  </>
                )}
                {session.category !== "" && (
                  <>
                    <span className="text-xs text-neutral-400">·</span>
                    <span className="text-xs text-foreground-muted">{session.category}</span>
                  </>
                )}
              </span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

type DetailActions = {
  back: () => void;
  unassign: () => void;
  confirm: (confirmed: boolean) => void;
};

function DetailPane({
  detail,
  slug,
  t,
  actions,
}: {
  detail: Detail;
  slug: string;
  t: Translate["t"];
  actions: DetailActions;
}) {
  const availability = JSON.stringify(detail.availability);
  const placement = detail.placement;
  const armData = {
    "data-assign-session-pk": detail.id,
    "data-assign-duration": detail.minutes,
    "data-assign-participants-limit": detail.participantsLimit,
    "data-assign-back-url": "browse",
    "data-assign-confirmed": placement?.confirmed === true ? "true" : "false",
    "data-assign-availability": availability,
  };
  return (
    <div id="left-pane" className="card w-full lg:w-72 flex-none p-3">
      <div className="flex items-center justify-between mb-3">
        <button
          type="button"
          className="text-sm text-foreground-muted hover:text-foreground"
          onClick={actions.back}
        >
          ← {t("Back")}
        </button>
        <h3 className="font-semibold text-foreground text-sm">{t("Session details")}</h3>
      </div>
      <div className="mb-3">
        <div className="font-medium text-foreground">{detail.title}</div>
        {detail.facilitators.length === 0 ? (
          <div className="text-sm text-foreground-muted">{t("No facilitator")}</div>
        ) : (
          detail.facilitators.map((name) => (
            <div key={name} className="text-sm text-foreground-secondary">
              {name}
            </div>
          ))
        )}
      </div>
      <div className="mb-3">
        <Button
          href={`/panel/event/${slug}/proposals/${detail.id}/`}
          variant="secondary"
          size="sm"
          icon={documentTextOutline}
        >
          {t("View proposal")}
        </Button>
      </div>
      <div className="flex flex-wrap gap-3 text-xs text-foreground-muted mb-3">
        <span>
          <Icon icon={clockOutline} className="w-3.5 h-3.5 inline" /> {detail.minutes} min
        </span>
        {detail.participantsLimit > 0 && (
          <span>
            <Icon icon={usersOutline} className="w-3.5 h-3.5 inline" /> {detail.participantsLimit}
          </span>
        )}
        {detail.minAge > 0 && (
          <span>
            <Icon icon={shieldExclamationOutline} className="w-3.5 h-3.5 inline" />{" "}
            {t("%(age)s+", { age: detail.minAge })}
          </span>
        )}
      </div>
      {detail.description !== "" && (
        <div className="text-sm text-foreground-secondary mb-3 line-clamp-4">
          {detail.description}
        </div>
      )}
      <div className="mb-3">
        <div className="text-xs font-medium text-foreground-muted uppercase tracking-wide mb-1">
          {t("Assignment")}
        </div>
        {placement === null ? (
          <>
            <div className="text-sm text-neutral-400 mb-2">{t("Not assigned")}</div>
            <button type="button" className="btn btn-secondary text-sm w-full" {...armData}>
              {t("Assign")}
            </button>
          </>
        ) : (
          <>
            <div className="bg-info-bg border border-info-light rounded p-2 text-sm mb-2">
              <div className="text-info-text font-medium">{placement.time}</div>
              <div className="text-info text-xs">
                {t("Room")}: {placement.room ?? t("No space")}
              </div>
            </div>
            <div className="flex gap-2">
              <button type="button" className="btn btn-secondary text-sm flex-1" {...armData}>
                {t("Reassign")}
              </button>
              <button
                type="button"
                className="btn btn-danger text-sm flex-1"
                onClick={actions.unassign}
              >
                {t("Unassign")}
              </button>
            </div>
            <div className="mt-2">
              {placement.confirmed ? (
                <>
                  <div className="text-xs text-success mb-2">✓ {t("Schedule confirmed")}</div>
                  <button
                    type="button"
                    className="btn btn-secondary px-3 py-1.5 text-xs gap-1.5 rounded-xl"
                    onClick={() => actions.confirm(false)}
                  >
                    {t("Undo confirmation")}
                  </button>
                </>
              ) : (
                <>
                  <div className="text-xs text-foreground-muted mb-2">
                    {t("Schedule not confirmed")}
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary px-3 py-1.5 text-xs gap-1.5 rounded-xl"
                    onClick={() => actions.confirm(true)}
                  >
                    {t("Confirm schedule")}
                  </button>
                </>
              )}
            </div>
          </>
        )}
      </div>
      {detail.offered.length > 0 && (
        <div className="mb-3">
          <div className="text-xs font-medium text-foreground-muted uppercase tracking-wide mb-1">
            {t("Offered times")}
          </div>
          <div className="space-y-1">
            {detail.offered.map((label) => (
              <div
                key={label}
                className="text-xs text-foreground-secondary bg-bg-tertiary rounded px-2 py-1"
              >
                {label}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** Django's `panel/timetable.html`: the grid, the sessions to assign, and the conflicts. */
export default function Timetable({
  shell,
  chrome,
  grid: firstGrid,
  conflicts: firstConflicts,
  filters,
}: {
  shell: ShellProps;
  chrome: Chrome;
  grid: GridData;
  conflicts: Conflict[];
  filters: Filters;
}) {
  const { t, n } = translator(shell.locale);
  const slug = chrome.event.slug;
  const base = `/panel/event/${slug}/timetable`;
  const token = (usePage().props.csrfToken ?? "") as string;
  const renderedSearch = useSearch();
  const [grid, setGrid] = useState(firstGrid);
  const [conflicts, setConflicts] = useState(firstConflicts);
  const [list, setList] = useState<SessionList | null>(null);
  const [query, setQuery] = useState<ListQuery>({
    search: filters.search,
    category: filters.category,
    maxDuration: filters.maxDuration,
  });
  const [opened, setOpened] = useState<number | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const firstOpen = useRef(firstConflicts.length > 0);
  useEffect(() => setGrid(firstGrid), [firstGrid]);
  useEffect(() => setConflicts(firstConflicts), [firstConflicts]);
  // An answer to an earlier read must not replace what a later one showed.
  const listRead = useRef(0);
  const detailRead = useRef(0);
  const loadList = useCallback(async () => {
    listRead.current += 1;
    const read = listRead.current;
    const url = withQuery(`${base}/parts/sessions/`, currentSearch(), {
      search: query.search === "" ? null : query.search,
      category: query.category === null ? null : String(query.category),
      max_duration: query.maxDuration === null ? null : String(query.maxDuration),
    });
    const found = await getJson<SessionList>(url);
    if (found !== null && read === listRead.current) setList(found);
  }, [base, query]);
  const loadDetail = useCallback(
    async (id: number) => {
      detailRead.current += 1;
      const read = detailRead.current;
      const found = await getJson<Detail>(`${base}/parts/session/${id}/`);
      if (found !== null && read === detailRead.current) setDetail(found);
    },
    [base],
  );
  useEffect(() => {
    void loadList();
  }, [loadList]);
  useEffect(() => {
    if (opened === null) setDetail(null);
    else void loadDetail(opened);
  }, [opened, loadDetail]);
  // Django re-fetches the pane on every click, so reopening the shown session reloads it too.
  const openSession = (id: number) => {
    if (id === opened) void loadDetail(id);
    else setOpened(id);
  };
  useEffect(() => paneChanged(), [detail, opened]);
  useEffect(() => gridChanged(), [grid]);
  useEffect(() => {
    const refresh = () => {
      const search = currentSearch();
      void getJson<GridData>(`${base}/parts/grid/${search}`).then(
        (found) => found !== null && setGrid(found),
      );
      void getJson<Conflict[]>(`${base}/parts/conflicts/${search}`).then(
        (found) => found !== null && setConflicts(found),
      );
      void loadList();
    };
    const pane = () => setOpened(null);
    document.body.addEventListener("timetableChanged", refresh);
    document.body.addEventListener("timetablePane", pane);
    return () => {
      document.body.removeEventListener("timetableChanged", refresh);
      document.body.removeEventListener("timetablePane", pane);
    };
  }, [base, loadList]);
  useEffect(
    () => install(token, (message, action, run) => setPending({ message, action, run })),
    [token],
  );
  const post = async (path: string, fields: Record<string, string>) => {
    const body = new URLSearchParams({ ...fields, csrfmiddlewaretoken: token });
    let response: Response;
    try {
      response = await fetch(`${base}/do/${path}/`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "X-CSRFToken": token },
        body,
      });
    } catch (error) {
      console.warn("Timetable: the change did not reach the server.", error);
      alert(t("Network error saving the change. Please try again."));
      return false;
    }
    if (!response.ok) {
      alert(
        t("Could not save the change (server returned %(status)s).", { status: response.status }),
      );
      return false;
    }
    changed();
    return true;
  };
  const actions: DetailActions = {
    back: () => setOpened(null),
    unassign: () => {
      if (detail === null) return;
      void post("unassign", { session_pk: String(detail.id) }).then((ok) => {
        if (ok) setOpened(null);
      });
    },
    confirm: (confirmed) => {
      if (detail === null) return;
      const id = detail.id;
      void post("confirm", { session_pk: String(id), confirmed: String(confirmed) }).then((ok) => {
        if (ok) void loadDetail(id);
      });
    },
  };
  const goTo = (page: number) =>
    router.visit(withQuery(`${base}/`, currentSearch(), { room_page: String(page) }), {
      preserveScroll: true,
    });
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="timetable"
      title={t("Schedule")}
      subtitle={chrome.event.name}
      actions={
        <div
          id="assign-mode-banner"
          className="hidden flex items-center gap-3 rounded-lg bg-primary/10 px-3 py-1.5 text-primary"
        >
          <span className="text-sm font-medium">
            {t("Click a position on the grid to place the session")}
          </span>
          <button
            id="assign-mode-cancel"
            type="button"
            className="whitespace-nowrap rounded border border-primary/40 px-2 py-1 text-xs font-medium hover:bg-primary/20 transition"
          >
            {t("Cancel")} (Esc)
          </button>
        </div>
      }
    >
      <TabShell tabs={timetableTabs(t, slug, "timetable")}>
        <>
          <FilterBar
            filters={filters}
            grid={grid}
            base={base}
            t={t}
            chips={<Chips filters={filters} query={query} setQuery={setQuery} t={t} />}
          />
          <div className="flex flex-col lg:flex-row gap-4 items-start">
            <div className="flex flex-col gap-3 w-full lg:w-72 lg:flex-none">
              {opened !== null && detail !== null && detail.id === opened ? (
                <DetailPane detail={detail} slug={slug} t={t} actions={actions} />
              ) : (
                <BrowsePane
                  list={list}
                  query={query}
                  setQuery={setQuery}
                  t={t}
                  n={n}
                  onOpen={openSession}
                />
              )}
              <details id="conflicts-fold" className="card p-3" open={firstOpen.current}>
                <ConflictPanel conflicts={conflicts} t={t} n={n} onOpen={openSession} />
              </details>
            </div>
            <div className="flex-1 min-w-0 w-full">
              <div
                id="timetable-grid"
                data-assign-url={`${base}/do/assign/`}
                data-confirm-move={t(
                  "The schedule of this program item is confirmed. Moving it will clear the confirmation.",
                )}
                data-confirm-move-action={t("Move")}
                data-drop-occupied={t("Room taken")}
                data-drop-too-small={t("Room too small")}
                data-drop-closed={t("Extends the day")}
                data-offered-label={t("Suits the facilitator")}
              >
                <Grid
                  grid={grid}
                  t={t}
                  hourLink={(changes) => withQuery(`${base}/`, renderedSearch, changes)}
                  goTo={goTo}
                  onOpen={openSession}
                />
              </div>
            </div>
          </div>
        </>
      </TabShell>
      <ConfirmDialog
        open={pending !== null}
        message={pending?.message ?? ""}
        labels={{
          title: t("Please confirm"),
          cancel: t("Cancel"),
          confirm: pending?.action ?? t("Confirm"),
        }}
        onClose={() => setPending(null)}
        onConfirm={() => pending?.run()}
      />
    </PanelLayout>
  );
}
