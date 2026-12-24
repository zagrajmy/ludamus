import { useCallback, useEffect, useRef, useState } from "react";

import { answerOf, type Message, type Result } from "./protocol";
import { attempt } from "../attempt";
import { isNumber, isRecord, isText, type Json, type JsonRecord } from "../json";

export type Queued = {
  body: string;
  createdAt: number;
  mentions: string[];
  nonce: string;
  refusal: string | null;
};

type Socket = {
  addEventListener(type: "open", listener: () => void): void;
  call: <T>(method: string, args?: unknown[]) => Promise<T>;
  removeEventListener(type: "open", listener: () => void): void;
};

const LATER = new Set(["rate_limited", "timeout"]);
const RETRY_MS = 3000;

const PREFIX = "parley.outbox.";

const unsaved = new Map<string, Queued[]>();

const hasTexts = ({ body, nonce, refusal }: JsonRecord) =>
  [body, nonce, refusal ?? ""].every(isText);

const isQueued = (item: Json): item is Queued =>
  isRecord(item) && isNumber(item.createdAt) && Array.isArray(item.mentions) && hasTexts(item);

function parsed(raw: string | null) {
  if (raw === null) return [];
  try {
    const items: Json = JSON.parse(raw);
    return Array.isArray(items) ? items.filter(isQueued) : [];
  } catch {
    return [];
  }
}

globalThis.addEventListener("storage", ({ key, newValue }) => {
  if (key?.startsWith(PREFIX) === true) unsaved.set(key, parsed(newValue));
});

function load(key: string) {
  const known = unsaved.get(key);
  if (known !== undefined) return known;
  try {
    return parsed(localStorage.getItem(key));
  } catch {
    return [];
  }
}

function save(key: string, queue: Queued[]) {
  unsaved.set(key, queue);
  attempt(() => {
    if (queue.length === 0) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(queue));
  });
}

export function useOutbox({
  held,
  offline,
  onMuted,
  onRefused,
  onSent,
  roomId,
  socket,
  userId,
}: {
  held: boolean;
  offline: boolean;
  onMuted: () => void;
  onRefused: (code: string) => void;
  onSent: (message: Message) => void;
  roomId: string;
  socket: Socket;
  userId: string;
}) {
  const key = `${PREFIX}${userId}.${roomId}`;
  const [queue, setQueue] = useState(() => load(key));
  const [wake, setWake] = useState(0);
  const latest = useRef({ onMuted, onRefused, onSent, queue });
  useEffect(() => {
    latest.current = { onMuted, onRefused, onSent, queue };
  });

  const change = useCallback(
    (edit: (current: Queued[]) => Queued[]) => {
      const next = edit(load(key));
      save(key, next);
      setQueue(next);
    },
    [key],
  );

  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (event.key === key) setQueue(load(key));
    };
    globalThis.addEventListener("storage", changed);
    return () => globalThis.removeEventListener("storage", changed);
  }, [key]);

  useEffect(() => {
    const opened = () => setWake((count) => count + 1);
    socket.addEventListener("open", opened);
    return () => socket.removeEventListener("open", opened);
  }, [socket]);

  const sent = useCallback(
    (nonce: string, message: Message) => {
      change((current) => current.filter((each) => each.nonce !== nonce));
      latest.current.onSent(message);
    },
    [change],
  );
  const refused = useCallback(
    (nonce: string, code: string) => {
      console.warn("parley: message refused", { code, room: roomId });
      change((current) =>
        current.map((each) => (each.nonce === nonce ? { ...each, refusal: code } : each)),
      );
      if (code === "muted") latest.current.onMuted();
      else latest.current.onRefused(code);
    },
    [change, roomId],
  );

  const nextNonce = queue.find(({ refusal }) => refusal === null)?.nonce;
  useEffect(() => {
    const item = latest.current.queue.find(({ nonce }) => nonce === nextNonce);
    if (item === undefined || held || offline) return;
    let active = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const { body, mentions, nonce } = item;
    const call = socket.call<Result<Message>>("sendMessage", [{ body, mentions, nonce }]);
    void answerOf(call).then((result) => {
      if (!active) return;
      if (result.ok) sent(nonce, result.value);
      else if (LATER.has(result.code)) retry = setTimeout(() => setWake((n) => n + 1), RETRY_MS);
      else refused(nonce, result.code);
    });
    return () => {
      active = false;
      clearTimeout(retry);
    };
  }, [held, nextNonce, offline, refused, sent, socket, wake]);

  return {
    discard: (nonce: string) => change((current) => current.filter((each) => each.nonce !== nonce)),
    enqueue: (draft: { body: string; mentions: string[] }) =>
      change((current) => [
        ...current,
        { ...draft, createdAt: Date.now(), nonce: crypto.randomUUID(), refusal: null },
      ]),
    queue,
    retry: (nonce: string) =>
      change((current) =>
        current.map((each) => (each.nonce === nonce ? { ...each, refusal: null } : each)),
      ),
  };
}
