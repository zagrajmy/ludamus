import {
  type Dispatch,
  type ReactNode,
  type SetStateAction,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

import { Conversation } from "./conversation";
import { asRoom, conversationsApi, counterpart, refusal } from "./conversations";
import { Courier } from "./courier";
import { type Blocks, Details } from "./details";
import { counted } from "./format";
import { IconButton, TitleBar } from "./header";
import { Icon } from "./icons";
import { BlockedPeople, NewGroup, NewMessage } from "./people";
import {
  agentUrl,
  type Bootstrap,
  type ConversationInfo,
  type Person,
  type Room,
  type RoomActivity,
} from "./protocol";
import { useUnsent } from "./outbox";
import { forgetOutboxes } from "./outbox-store";
import { roomCache } from "./room-cache";
import { RoomList } from "./room-list";
import { type Activity, type Source, useActivity } from "./use-activity";
import { useFloatingWindow } from "./use-floating-window";
import { useSwipeToClose } from "./use-swipe-to-close";
import { targetsInside } from "../dom";

type OpenView =
  | { kind: "blocked" }
  | { kind: "compose" }
  | { kind: "details"; roomId: string }
  | { kind: "entry" }
  | { kind: "group" }
  | { kind: "list" }
  | { kind: "room"; roomId: string };
type View = OpenView | { kind: "closed"; left: OpenView };

const ENTRY: OpenView = { kind: "entry" };
const toggled = (view: View) => {
  const next: View = view.kind === "closed" ? view.left : { kind: "closed", left: view };
  return next;
};

function arrange(rooms: Room[], pageRoom: string) {
  const here = rooms.find(({ id }) => id === pageRoom);
  const own = rooms.filter(({ moderating }) => !moderating);
  return {
    here,
    listed: here?.moderating ? [here, ...own] : own,
    moderated: rooms.filter(({ moderating }) => moderating),
    opensOn: here?.moderating ? undefined : here,
    own,
  };
}

function settle(view: View, rooms: Room[], first: Room | undefined) {
  const gone = "roomId" in view && !rooms.some(({ id }) => id === view.roomId);
  if (view.kind !== "entry" && !gone) return view;
  const landing: View = first === undefined ? { kind: "list" } : { kind: "room", roomId: first.id };
  return landing;
}

type Shell = { closeLabel: string; connectionError: string; loading: string; retry: string };

const PASS_REFUSED_WINDOW = 5000;
const STALE_RETRY_MS = 30_000;

class SignedOut extends Error {}

async function passFrom(bootstrapUrl: string) {
  const response = await fetch(bootstrapUrl, { credentials: "same-origin" });
  if (response.status === 401) throw new SignedOut("bootstrap");
  if (!response.ok) throw new Error("bootstrap");
  const data: Bootstrap = await response.json();
  const exchange = await fetch(new URL("/auth/exchange", agentUrl(data.agentHost)), {
    body: JSON.stringify({ token: data.capabilityToken }),
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    method: "POST",
  });
  if (!exchange.ok) throw new Error("exchange");
  return data;
}
const LAUNCHER =
  "parley-launcher fixed right-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 size-11 place-items-center rounded-full bg-primary transition-[background-color,transform] duration-150 hover:bg-primary-hover active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus";

function Launcher({
  expanded,
  label,
  onClick,
  unreadLabel,
  unreadRooms,
}: {
  expanded: boolean;
  label: string;
  onClick: () => void;
  unreadLabel: string;
  unreadRooms: number;
}) {
  const launcher = useRef<HTMLButtonElement>(null);
  const wasExpanded = useRef(expanded);
  useEffect(() => {
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (wasExpanded.current && !expanded && lost) launcher.current?.focus();
    wasExpanded.current = expanded;
  }, [expanded]);
  return (
    <button
      aria-controls="parley-panel"
      aria-describedby={unreadRooms > 0 ? "parley-unread" : undefined}
      aria-expanded={expanded}
      aria-label={label}
      className={`${LAUNCHER} ${expanded ? "hidden float:grid" : "grid"}`}
      onClick={onClick}
      ref={launcher}
      type="button"
    >
      <Icon className="size-5.5" name="Chat" />
      {unreadRooms > 0 && (
        <span
          className="absolute -top-1 -right-1 grid h-4 min-w-4 place-items-center rounded-full bg-danger px-1 text-[0.625rem] leading-none font-bold text-white tabular-nums ring-2 ring-bg-secondary"
          id="parley-unread"
        >
          <span aria-hidden="true">{unreadRooms}</span>
          <span className="sr-only">{unreadLabel}</span>
        </span>
      )}
    </button>
  );
}

function Frame({
  children,
  close,
  label,
  open,
}: {
  children: ReactNode;
  close: () => void;
  label: string;
  open: boolean;
}) {
  const { drag, frame, placed } = useFloatingWindow();
  const swipe = useSwipeToClose(frame, close);
  useLayoutEffect(() => {
    if (!open) return;
    const button = document
      .querySelector('[aria-controls="parley-panel"]')!
      .getBoundingClientRect();
    if (button.width === 0) return;
    const { offsetLeft, offsetTop, style } = frame.current!;
    style.setProperty(
      "transform-origin",
      `${button.left + button.width / 2 - offsetLeft}px ${button.top + button.height / 2 - offsetTop}px`,
    );
  }, [frame, open]);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (targetsInside(event, frame.current!)) close();
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [close, frame]);
  return (
    <div
      aria-label={label}
      className={`parley-frame fixed inset-0 z-50 flex flex-col overflow-hidden bg-(--parley-surface) text-foreground float:inset-auto float:h-(--parley-height) float:w-(--parley-width) float:rounded-[20px] float:border float:border-border float:shadow-(--parley-elevation) ${
        placed === undefined
          ? "float:right-4 float:bottom-[calc(max(1rem,env(safe-area-inset-bottom))+3.75rem)]"
          : "float:top-(--parley-y) float:left-(--parley-x)"
      }`}
      hidden={!open}
      id="parley-panel"
      onPointerDown={(event) => {
        drag(event);
        swipe(event);
      }}
      ref={frame}
      role="dialog"
      style={placed}
    >
      {children}
    </div>
  );
}

type Badge = { label: string; rooms: number };
const NO_BADGE: Badge = { label: "", rooms: 0 };

type Feeds = Record<string, Activity>;
const INBOX = "inbox";

function Feed({
  bootstrap,
  name,
  onPassClosed,
  report,
  source,
}: {
  bootstrap: Bootstrap;
  name: string;
  onPassClosed: () => void;
  report: (name: string, feed: Activity) => void;
  source: Source;
}) {
  const feed = useActivity(bootstrap, source, onPassClosed);
  useEffect(() => report(name, feed), [feed, name, report]);
  return null;
}

function useLastRoom(roomId: string | null) {
  const [last, setLast] = useState(roomId);
  if (roomId !== null && roomId !== last) setLast(roomId);
  return last;
}

function Connected({
  bootstrap,
  linked,
  onBadge,
  onLinkFollowed,
  onPassClosed,
  pageRoom,
  setView,
  view,
}: {
  bootstrap: Bootstrap;
  linked: string;
  onBadge: (badge: Badge) => void;
  onLinkFollowed: () => void;
  onPassClosed: () => void;
  pageRoom: string;
  setView: Dispatch<SetStateAction<View>>;
  view: View;
}) {
  const { copy, user } = bootstrap;
  const api = useMemo(() => conversationsApi(bootstrap), [bootstrap]);
  const [conversations, setConversations] = useState(bootstrap.conversations);
  const cache = useMemo(() => roomCache(), []);
  const [blocked, setBlocked] = useState(bootstrap.blocked);
  const blockedIds = new Set(blocked.map(({ id }) => id));
  const detailsTrigger = useRef<HTMLButtonElement>(null);
  const detailsBack = useRef<HTMLButtonElement>(null);
  const rooms = [
    ...bootstrap.rooms,
    ...conversations.map((conversation) => asRoom(conversation, copy.typingSomeone)),
  ];
  const [feeds, setFeeds] = useState<Feeds>({});
  const report = useCallback(
    (name: string, feed: Activity) => setFeeds((known) => ({ ...known, [name]: feed })),
    [],
  );
  const spheres = [...new Set(bootstrap.rooms.map(({ sphere }) => String(sphere)))];
  const listening = bootstrap.canMessage || conversations.length > 0;
  const inboxActivity = feeds[INBOX]?.activity;
  const activity: Record<string, RoomActivity> = Object.assign(
    {},
    ...Object.values(feeds).map((feed) => feed.activity),
  );
  const { here, listed, moderated, opensOn, own } = arrange(rooms, pageRoom);
  const { moderationUrl } = bootstrap;
  const linkedRoom = rooms.find(({ id }) => linked === id || linked.startsWith(`${id}:`));
  const linkFailed = linked !== "" && linkedRoom === undefined;
  const single =
    own.length === 1 && moderationUrl === null && !bootstrap.canMessage ? own[0] : undefined;
  const shown = settle(view, rooms, linkedRoom ?? (linkFailed ? undefined : (opensOn ?? single)));
  const roomId = shown.kind === "room" || shown.kind === "details" ? shown.roomId : null;
  const room = rooms.find(({ id }) => id === roomId);
  const current = useLastRoom(roomId);
  const unsent = useUnsent(
    user.id,
    rooms.map(({ id }) => id),
  );
  const unreadRooms = own.filter(
    ({ id }) => activity[id]?.unread === true && !(shown.kind === "room" && roomId === id),
  ).length;
  const unreadLabel = counted(copy, "unreadCount", unreadRooms);
  useEffect(() => {
    onBadge({ label: unreadLabel, rooms: unreadRooms });
    return () => onBadge(NO_BADGE);
  }, [onBadge, unreadLabel, unreadRooms]);

  const refresh = useCallback(async () => {
    const answer = await api.list();
    if (answer.ok) setConversations(answer.value);
    return answer;
  }, [api]);
  const asked = useRef(new Set<string>());
  useEffect(() => {
    const unknown = Object.keys(inboxActivity ?? {}).filter(
      (id) =>
        !asked.current.has(id) && !conversations.some((conversation) => conversation.id === id),
    );
    if (unknown.length === 0) return;
    for (const id of unknown) asked.current.add(id);
    void refresh();
  }, [conversations, inboxActivity, refresh]);
  const refused = useCallback(
    async (id: string) => {
      const answer = await refresh();
      if (!answer.ok || answer.value.some((conversation) => conversation.id === id)) return true;
      cache.forget(id);
      setView((current) =>
        (current.kind === "room" || current.kind === "details") && current.roomId === id
          ? { kind: "list" }
          : current,
      );
      return false;
    },
    [cache, refresh, setView],
  );

  const upsert = (conversation: ConversationInfo) =>
    setConversations((known) =>
      known.some(({ id }) => id === conversation.id)
        ? known.map((each) => (each.id === conversation.id ? conversation : each))
        : [conversation, ...known],
    );
  const drop = (id: string) => {
    cache.forget(id);
    setConversations((known) => known.filter((each) => each.id !== id));
    setView({ kind: "list" });
  };

  const close = useCallback(() => setView(toggled), [setView]);
  const open = (target: Room) => {
    onLinkFollowed();
    setView({ kind: "room", roomId: target.id });
  };
  const opened = (conversation: ConversationInfo) => {
    upsert(conversation);
    open(asRoom(conversation, copy.typingSomeone));
  };
  const toList = () => setView({ kind: "list" });

  const previous = useRef(shown.kind);
  useEffect(() => {
    if (shown.kind === "details") detailsBack.current?.focus();
    else if (shown.kind === "room" && previous.current === "details")
      detailsTrigger.current?.focus();
    previous.current = shown.kind;
  }, [shown.kind]);

  const blocks: Blocks = {
    block: async (person: Person) => {
      const answer = await api.block(person.id);
      if (!answer.ok) return refusal(answer.code, copy);
      setBlocked((known) => [...known.filter(({ id }) => id !== person.id), person]);
      void refresh();
      return null;
    },
    has: (userId) => blockedIds.has(userId),
    unblock: async (person: Person) => {
      const answer = await api.unblock(person.id);
      if (!answer.ok) return refusal(answer.code, copy);
      setBlocked((known) => known.filter(({ id }) => id !== person.id));
      void refresh();
      return null;
    },
  };

  const answersFor = (target: Room) => {
    const decline = async () => {
      const answer = await api.decline(target.id);
      if (!answer.ok) return refusal(answer.code, copy);
      drop(target.id);
      return null;
    };
    return {
      accept: async () => {
        const answer = await api.accept(target.id);
        if (!answer.ok) return refusal(answer.code, copy);
        upsert(answer.value);
        return null;
      },
      block: async () => {
        const other = counterpart(target.conversation!, user.id);
        const problem = other === undefined ? null : await blocks.block(other);
        return problem ?? decline();
      },
      decline,
    };
  };

  return (
    <>
      {spheres.map((sphere) => (
        <Feed
          bootstrap={bootstrap}
          key={sphere}
          name={sphere}
          onPassClosed={onPassClosed}
          report={report}
          source={{ sphere }}
        />
      ))}
      {listening && (
        <Feed
          bootstrap={bootstrap}
          name={INBOX}
          onPassClosed={onPassClosed}
          report={report}
          source={{ inbox: true }}
        />
      )}
      {rooms.map(
        (each) =>
          each.canWrite &&
          each.id !== roomId &&
          unsent.waiting.has(each.id) && (
            <Courier
              bootstrap={bootstrap}
              cache={cache}
              key={each.id}
              onPassClosed={onPassClosed}
              onRefused={() => refused(each.id)}
              room={each}
            />
          ),
      )}
      {shown.kind !== "closed" && (
        <>
          {shown.kind === "list" && (
            <RoomList
              activity={activity}
              blocked={blockedIds}
              bootstrap={bootstrap}
              close={close}
              compose={bootstrap.canMessage ? () => setView({ kind: "compose" }) : null}
              current={current}
              here={here}
              moderation={moderationUrl === null ? null : { rooms: moderated, url: moderationUrl }}
              notice={linkFailed ? copy.linkUnavailable : null}
              open={open}
              refused={unsent.refused}
              rooms={listed}
              showBlocked={
                !bootstrap.canMessage && blocked.length > 0
                  ? () => setView({ kind: "blocked" })
                  : null
              }
            />
          )}
          {shown.kind === "compose" && (
            <NewMessage
              api={api}
              back={toList}
              blocked={blocked.length}
              bootstrap={bootstrap}
              close={close}
              newGroup={() => setView({ kind: "group" })}
              showBlocked={() => setView({ kind: "blocked" })}
              started={opened}
            />
          )}
          {shown.kind === "blocked" && (
            <BlockedPeople
              back={
                bootstrap.canMessage
                  ? { label: copy.backToNewMessage, run: () => setView({ kind: "compose" }) }
                  : { label: copy.backLabel, run: toList }
              }
              bootstrap={bootstrap}
              close={close}
              people={blocked}
              unblock={blocks.unblock}
            />
          )}
          {shown.kind === "group" && (
            <NewGroup
              api={api}
              back={() => setView({ kind: "compose" })}
              bootstrap={bootstrap}
              close={close}
              created={opened}
            />
          )}
          {room !== undefined && (
            <>
              <div className={shown.kind === "details" ? "hidden" : "flex min-h-0 flex-1 flex-col"}>
                <Conversation
                  answers={answersFor(room)}
                  back={single === undefined ? toList : null}
                  blocked={blockedIds}
                  bootstrap={bootstrap}
                  cache={cache}
                  close={close}
                  detailsTrigger={detailsTrigger}
                  key={room.id}
                  onBlock={room.conversation?.kind === "direct" ? null : blocks.block}
                  onPassClosed={onPassClosed}
                  onRead={(messageId) =>
                    feeds[room.sphere === undefined ? INBOX : String(room.sphere)]?.markRead(
                      room.id,
                      messageId,
                    )
                  }
                  onRefused={() => refused(room.id)}
                  onStranger={() => void refresh()}
                  openDetails={
                    room.conversation === undefined
                      ? null
                      : () => setView({ kind: "details", roomId: room.id })
                  }
                  room={room}
                />
              </div>
              {shown.kind === "details" && room.conversation !== undefined && (
                <Details
                  api={api}
                  back={() => setView({ kind: "room", roomId: room.id })}
                  backRef={detailsBack}
                  blocks={blocks}
                  bootstrap={bootstrap}
                  close={close}
                  conversation={room.conversation}
                  left={() => drop(room.id)}
                  updated={upsert}
                />
              )}
            </>
          )}
        </>
      )}
    </>
  );
}

function Connecting({
  close,
  failed,
  retry,
  shell,
}: {
  close: () => void;
  failed: boolean;
  retry: () => void;
  shell: Shell;
}) {
  return (
    <>
      <TitleBar className="justify-end">
        <IconButton icon="Close" label={shell.closeLabel} onClick={close} />
      </TitleBar>
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-8 pb-10 text-center">
        {failed ? (
          <div className="contents" role="alert">
            <span className="grid size-12 place-items-center rounded-full bg-danger-bg text-danger-text">
              <Icon className="size-6" name="Warning" />
            </span>
            <p className="text-sm text-foreground-secondary">{shell.connectionError}</p>
            <button className="btn btn-primary text-sm" onClick={retry} type="button">
              {shell.retry}
            </button>
          </div>
        ) : (
          <p className="flex items-center gap-2 text-sm text-foreground-muted" role="status">
            <span className="parley-pulse size-2 rounded-full bg-primary" />
            {shell.loading}
          </p>
        )}
      </div>
    </>
  );
}

function Parley({
  bootstrapUrl,
  initialOpen,
  launcherLabel,
  linked,
  pageRoom,
  shell,
}: {
  bootstrapUrl: string;
  initialOpen: boolean;
  launcherLabel: string;
  linked: string;
  pageRoom: string;
  shell: Shell;
}) {
  const [link, setLink] = useState(linked);
  const followLink = useCallback(() => setLink(""), []);
  const [view, setView] = useState<View>(initialOpen ? ENTRY : { kind: "closed", left: ENTRY });
  const [bootstrap, setBootstrap] = useState<Bootstrap | null>(null);
  const [stale, setStale] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [badge, setBadge] = useState(NO_BADGE);
  const loadedAt = useRef(0);
  const wanted = view.kind !== "closed";
  const [visible, setVisible] = useState(() => document.visibilityState === "visible");
  useEffect(() => {
    if (visible) return;
    const shown = () => setVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", shown);
    return () => document.removeEventListener("visibilitychange", shown);
  }, [visible]);

  const passClosed = useCallback(() => {
    if (Date.now() - loadedAt.current >= PASS_REFUSED_WINDOW) setStale(true);
    else {
      setFailed(true);
      setBootstrap(null);
    }
  }, []);

  const signedOut = useCallback(() => {
    forgetOutboxes(null);
    setFailed(true);
    setBootstrap(null);
    setStale(false);
  }, []);

  useEffect(() => {
    if (!(wanted || visible) || (bootstrap !== null && !stale) || failed) return;
    let active = true;
    let later: ReturnType<typeof setTimeout> | undefined;
    const again = () => setAttempt((count) => count + 1);
    const load = async () => {
      try {
        const data = await passFrom(bootstrapUrl);
        if (!active) return;
        forgetOutboxes(data.user.id);
        loadedAt.current = Date.now();
        setBootstrap(data);
        setStale(false);
      } catch (error) {
        if (!active) return;
        if (error instanceof SignedOut) {
          signedOut();
          return;
        }
        if (stale) {
          later = setTimeout(again, STALE_RETRY_MS);
          globalThis.addEventListener("online", again, { once: true });
        } else if (wanted) setFailed(true);
      }
    };
    void load();
    return () => {
      active = false;
      clearTimeout(later);
      globalThis.removeEventListener("online", again);
    };
  }, [attempt, bootstrap, bootstrapUrl, failed, signedOut, stale, visible, wanted]);

  useEffect(() => {
    if (bootstrap === null) return;
    const encodedPayload = bootstrap.capabilityToken.split(".")[1];
    if (encodedPayload === undefined) return;
    const normalized = encodedPayload.replaceAll("-", "+").replaceAll("_", "/");
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
    const payload: { exp: number } = JSON.parse(atob(padded));
    const refreshAt = payload.exp * 1000 - 30_000;
    const timer = setTimeout(() => setStale(true), Math.max(1000, refreshAt - Date.now()));
    const shown = () => {
      if (document.visibilityState === "visible" && Date.now() >= refreshAt) setStale(true);
    };
    document.addEventListener("visibilitychange", shown);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", shown);
    };
  }, [bootstrap]);

  const close = () => setView(toggled);
  return (
    <>
      <Launcher
        expanded={wanted}
        label={launcherLabel}
        onClick={close}
        unreadLabel={badge.label}
        unreadRooms={badge.rooms}
      />
      <Frame close={close} label={bootstrap?.copy.title ?? launcherLabel} open={wanted}>
        {bootstrap === null ? (
          wanted && (
            <Connecting
              close={close}
              failed={failed}
              retry={() => {
                setFailed(false);
                setAttempt((count) => count + 1);
              }}
              shell={shell}
            />
          )
        ) : (
          <Connected
            bootstrap={bootstrap}
            key={bootstrap.capabilityToken}
            linked={link}
            onBadge={setBadge}
            onLinkFollowed={followLink}
            onPassClosed={passClosed}
            pageRoom={pageRoom}
            setView={setView}
            view={view}
          />
        )}
      </Frame>
    </>
  );
}

const chatLink = (hash: string) =>
  hash.startsWith("#parley:") ? hash.slice("#parley:".length) : "";

export function mountParley(element: HTMLElement, initialOpen: boolean) {
  const {
    closeLabel = "",
    connectionError = "",
    loading = "",
    pageRoom = "",
    retry = "",
  } = element.dataset;
  const root = createRoot(element);
  flushSync(() =>
    root.render(
      <Parley
        bootstrapUrl={element.dataset.bootstrapUrl ?? "/parley/bootstrap/"}
        initialOpen={initialOpen}
        launcherLabel={
          element.querySelector("[data-parley-launcher]")?.getAttribute("aria-label") ?? "Chat"
        }
        linked={chatLink(globalThis.location.hash)}
        pageRoom={pageRoom}
        shell={{ closeLabel, connectionError, loading, retry }}
      />,
    ),
  );
}
