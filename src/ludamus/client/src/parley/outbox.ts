import { useCallback, useEffect, useRef, useState } from "react";

import { answerOf, type Message, type Result } from "./protocol";

// A message written in this browser that the room has not taken yet. It
// keeps its nonce from the start, so sending it twice still makes one
// message: the Worker answers a repeated nonce with what it already holds.
export type Queued = {
  body: string;
  createdAt: number;
  mentions: string[];
  nonce: string;
  // Why the room turned it down; null while it waits its turn.
  refusal: string | null;
};

type Socket = {
  addEventListener(type: "open", listener: () => void): void;
  call: <T>(method: string, args?: unknown[]) => Promise<T>;
  removeEventListener(type: "open", listener: () => void): void;
};

// Answers that say "not yet" rather than "no": the socket went quiet, or the
// room's limit of 5 messages in 10 s is reached.
const LATER = new Set(["rate_limited", "timeout"]);
const RETRY_MS = 3000;

const PREFIX = "parley.outbox.";

// Each queue as this tab last saw it. NOTE: with storage off or full, a
// queue lives as long as the page.
const unsaved = new Map<string, Queued[]>();

const SHAPE = { body: "string", createdAt: "number", nonce: "string", refusal: "string" };

// Storage another version of this page wrote may hold anything.
const isQueued = (item: unknown): item is Queued => {
  const fields: Record<string, unknown> = { ...(item as object) };
  // NOTE: a message still waiting has no refusal (null).
  fields.refusal ??= "";
  return (
    Object.entries(SHAPE).every(([name, kind]) => typeof fields[name] === kind) &&
    Array.isArray(fields.mentions)
  );
};

function parsed(raw: string | null): Queued[] {
  if (raw === null) return [];
  try {
    const items: unknown = JSON.parse(raw);
    return Array.isArray(items) ? items.filter(isQueued) : [];
  } catch {
    return [];
  }
}

// Another tab's change, whether or not its room is open here.
globalThis.addEventListener("storage", ({ key, newValue }) => {
  if (key?.startsWith(PREFIX) === true) unsaved.set(key, parsed(newValue));
});

// This tab's copy once it has one, kept current by other tabs' changes.
function load(key: string): Queued[] {
  const known = unsaved.get(key);
  if (known !== undefined) return known;
  try {
    return parsed(localStorage.getItem(key));
  } catch {
    return [];
  }
}

function save(key: string, queue: Queued[]): void {
  unsaved.set(key, queue);
  try {
    if (queue.length === 0) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(queue));
  } catch {
    // NOTE: the copy in memory still sends.
  }
}

// Messages wait here, in this browser, for the room to take them: written
// offline, they go out in order once the socket is open. The queue is kept
// in storage under the person and the room, so a reload or another tab
// carries on with it.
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
  // Nothing goes out meanwhile: this person may not write here.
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

  // Another tab's changes to the same queue.
  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (event.key === key) setQueue(load(key));
    };
    globalThis.addEventListener("storage", changed);
    return () => globalThis.removeEventListener("storage", changed);
  }, [key]);

  // NOTE: the socket's own open, not `offline`, which is false before the
  // first connection as well.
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
  // NOTE: one refused for a mute is kept as well: it must not go out on its
  // own the moment the mute ends.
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

  // One send at a time, oldest first. A send cut short by a change here has
  // its answer ignored; the next try reuses the nonce.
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
