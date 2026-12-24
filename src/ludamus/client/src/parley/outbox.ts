import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { load, outboxKey, type Queued, save, subscribe } from "./outbox-store";
import { answerOf, type Message, type Result } from "./protocol";

type Socket = {
  addEventListener(type: "open", listener: () => void): void;
  call: <T>(method: string, args?: unknown[]) => Promise<T>;
  removeEventListener(type: "open", listener: () => void): void;
};

const LATER = new Set(["rate_limited", "timeout", "wrong_account"]);
const RETRY_MS = 3000;

const isWaiting = ({ refusal }: Queued) => refusal === null;
const isRefused = ({ refusal }: Queued) => refusal !== null;

function useRoomsHolding(kind: (item: Queued) => boolean, userId: string, roomIds: string[]) {
  const held = useSyncExternalStore(subscribe, () =>
    JSON.stringify(roomIds.filter((id) => load(outboxKey(userId, id)).some(kind))),
  );
  const ids: string[] = JSON.parse(held);
  return new Set(ids);
}

export const useUnsent = (userId: string, roomIds: string[]) => ({
  refused: useRoomsHolding(isRefused, userId, roomIds),
  waiting: useRoomsHolding(isWaiting, userId, roomIds),
});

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
  const key = outboxKey(userId, roomId);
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

  const nextNonce = queue.find(isWaiting)?.nonce;
  useEffect(() => {
    const item = latest.current.queue.find(({ nonce }) => nonce === nextNonce);
    if (item === undefined) return;
    if (held) {
      refused(item.nonce, "forbidden");
      return;
    }
    if (offline) return;
    let active = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const { body, mentions, nonce } = item;
    const call = socket.call<Result<Message>>("sendMessage", [
      { authorId: userId, body, mentions, nonce },
    ]);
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
  }, [held, nextNonce, offline, refused, sent, socket, userId, wake]);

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
