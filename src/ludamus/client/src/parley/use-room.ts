import type { CallOptions, StreamOptions } from "agents/client";

import { useAgent } from "agents/react";
import { useCallback, useEffect, useState } from "react";

import type { RoomCache } from "./room-cache";

import {
  agentUrl,
  answerOf,
  type Message,
  type ReactionChange,
  type Result,
  type Room,
  type RoomEvent,
} from "./protocol";
import { REDIAL_BY_HAND, useRedial } from "./use-redial";

type MessageListener = (event: MessageEvent<string>) => void;

type RoomAgent = {
  addEventListener: {
    (type: "close", listener: (event: { code: number }) => void): void;
    (type: "open", listener: () => void): void;
    (type: "message", listener: MessageListener): void;
  };
  call: <T = unknown>(
    method: string,
    args?: unknown[],
    options?: CallOptions | StreamOptions,
  ) => Promise<T>;
  reconnect: () => void;
  removeEventListener: {
    (type: "close", listener: (event: { code: number }) => void): void;
    (type: "open", listener: () => void): void;
    (type: "message", listener: MessageListener): void;
  };
};

const PAGE = 50;
const AGENTS = {
  conversation: "ParleyConversationAgent",
  event: "ParleyEventAgent",
  organizers: "ParleyOrganizersAgent",
  session: "ParleySessionAgent",
} as const;

export const withReactions = (messages: Message[], change: ReactionChange) =>
  messages.map((message) =>
    message.id === change.messageId
      ? { ...message, reactions: change.reactions, reactors: change.reactors }
      : message,
  );

const appendNewer = (page: Message[], rest: Message[]) => {
  const newest = page.at(-1)?.id ?? Number.NEGATIVE_INFINITY;
  return [...page, ...rest.filter(({ id }) => id > newest)];
};

const without = (record: Record<string, number>, key: string) =>
  Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));

export type Muted = { until: number | null } | null;

export type History = { retry: () => void; state: "failed" } | { state: "loading" | "ready" };

type Page = "earlier" | "latest";

const historyOf = ({
  answered,
  failure,
  reload,
}: {
  answered: boolean;
  failure: Page | null;
  reload: Record<Page, () => Promise<void>>;
}) => {
  const history: History =
    failure === null
      ? { state: answered ? "ready" : "loading" }
      : { retry: () => void reload[failure](), state: "failed" };
  return history;
};

function useHistory({
  agent,
  cache,
  roomId,
}: {
  agent: RoomAgent;
  cache: RoomCache;
  roomId: string;
}) {
  const [standIn, setStandIn] = useState(() => cache.recall(roomId) ?? []);
  const [messages, setMessages] = useState<Message[]>([]);
  const [answered, setAnswered] = useState(false);
  const [failure, setFailure] = useState<Page | null>(null);
  const [earlier, setEarlier] = useState(false);

  const fetchPage = useCallback(
    (beforeId?: number) =>
      answerOf(agent.call<Result<Message[]>>("loadBefore", [{ beforeId, limit: PAGE }])),
    [agent],
  );
  const settle = useCallback(
    (kind: Page, result: Result<Message[]>) => {
      if (!result.ok) {
        console.warn("parley: messages did not load", { code: result.code, kind, room: roomId });
        setFailure(kind);
        return;
      }
      const page = result.value;
      setFailure(null);
      setEarlier(page.length === PAGE);
      if (kind === "earlier") {
        setMessages((current) => [...page, ...current]);
        return;
      }
      setMessages((current) => appendNewer(page, current));
      setStandIn([]);
      setAnswered(true);
    },
    [roomId],
  );
  const loadEarlier = useCallback(async () => {
    setFailure(null);
    settle("earlier", await fetchPage(messages[0]?.id));
  }, [fetchPage, messages, settle]);
  const reloadLatest = async () => {
    setFailure(null);
    settle("latest", await fetchPage());
  };

  useEffect(() => {
    void fetchPage().then((result) => settle("latest", result));
  }, [fetchPage, settle]);

  useEffect(() => {
    if (answered) cache.remember(roomId, messages.slice(-PAGE));
  }, [answered, cache, messages, roomId]);

  return {
    earlier,
    history: historyOf({
      answered,
      failure,
      reload: { earlier: loadEarlier, latest: reloadLatest },
    }),
    loadEarlier,
    messages: appendNewer(standIn, messages),
    setMessages,
  };
}

export function useRoomSocket({
  agentHost,
  onPassClosed,
  onRefused,
  room,
}: {
  agentHost: string;
  onPassClosed: () => void;
  onRefused: () => Promise<boolean>;
  room: Room;
}) {
  const url = agentUrl(agentHost);
  const [offline, setOffline] = useState(false);
  const agent: RoomAgent = useAgent({
    agent: AGENTS[room.kind],
    host: url.host,
    name: room.id.slice(room.id.indexOf(":") + 1),
    protocol: url.protocol === "https:" ? "wss" : "ws",
    ...REDIAL_BY_HAND,
  });
  useRedial(agent, { onPassClosed, onRefused });
  useEffect(() => {
    const lost = () => setOffline(true);
    const back = () => setOffline(false);
    agent.addEventListener("close", lost);
    agent.addEventListener("open", back);
    return () => {
      agent.removeEventListener("close", lost);
      agent.removeEventListener("open", back);
    };
  }, [agent]);
  return { agent, offline };
}

export function useRoom({
  agentHost,
  cache,
  onPassClosed,
  onRefused,
  room,
  userId,
}: {
  agentHost: string;
  cache: RoomCache;
  onPassClosed: () => void;
  onRefused: () => Promise<boolean>;
  room: Room;
  userId: string;
}) {
  const [presence, setPresence] = useState(0);
  const [typing, setTyping] = useState<Record<string, number>>({});
  const [muted, setMuted] = useState<Muted>(null);
  const { agent, offline } = useRoomSocket({ agentHost, onPassClosed, onRefused, room });
  const { earlier, history, loadEarlier, messages, setMessages } = useHistory({
    agent,
    cache,
    roomId: room.id,
  });

  useEffect(() => {
    const listener = (raw: MessageEvent<string>) => {
      const event: RoomEvent = JSON.parse(raw.data);
      if (event.type === "message.created") {
        const message = event.payload;
        setMessages((current) =>
          current.some(({ id }) => id === message.id) ? current : [...current, message],
        );
        setTyping((current) => without(current, message.authorId));
      }
      if (event.type === "typing.changed") {
        const { expiresAt, userId: typist } = event.payload;
        if (typist !== userId)
          setTyping((current) =>
            expiresAt > Date.now() ? { ...current, [typist]: expiresAt } : without(current, typist),
          );
      }
      if (event.type === "restriction.changed") {
        const { mutedUntil, userId: target } = event.payload;
        if (target === userId)
          setMuted(mutedUntil === null || mutedUntil > Date.now() ? { until: mutedUntil } : null);
      }
      if (event.type === "message.deleted") {
        const { id } = event.payload;
        setMessages((current) =>
          current.map((message) =>
            message.id === id ? { ...message, body: "", deletedAt: Date.now() } : message,
          ),
        );
      }
      if (event.type === "reaction.changed")
        setMessages((current) => withReactions(current, event.payload));
      if (event.type === "presence.changed") setPresence(event.payload.count);
    };
    agent.addEventListener("message", listener);
    return () => agent.removeEventListener("message", listener);
  }, [agent, setMessages, userId]);

  useEffect(() => {
    const next = Math.min(...Object.values(typing));
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(
      () =>
        setTyping((current) =>
          Object.fromEntries(Object.entries(current).filter(([, expiry]) => expiry > Date.now())),
        ),
      Math.max(0, next - Date.now()) + 50,
    );
    return () => clearTimeout(timer);
  }, [typing]);

  const mutedUntil = muted?.until ?? null;
  useEffect(() => {
    if (mutedUntil === null) return;
    const timer = setTimeout(() => setMuted(null), Math.max(0, mutedUntil - Date.now()));
    return () => clearTimeout(timer);
  }, [mutedUntil]);

  return {
    agent,
    earlier,
    history,
    loadEarlier,
    messages,
    muted,
    offline,
    presence,
    setMessages,
    setMuted,
    typists: Object.keys(typing),
  };
}
