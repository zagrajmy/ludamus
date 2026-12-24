import { useCallback, useEffect, useRef, useState } from "react";

import { load, outboxKey, type Queued, save } from "./outbox-store";
import { answerOf, type Message, type Result } from "./protocol";

type Socket = {
  addEventListener(type: "open", listener: () => void): void;
  call: <T>(method: string, args?: unknown[]) => Promise<T>;
  removeEventListener(type: "open", listener: () => void): void;
};

// Answers that say "not yet" rather than "no": the socket went quiet, or the
// room's limit of 5 messages in 10 s is reached.
const LATER = new Set(["rate_limited", "timeout"]);
const RETRY_MS = 3000;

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
  // This person may not write here: what waits is refused at once.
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
    if (item === undefined) return;
    // NOTE: the room would refuse it too; saying so here needs no socket.
    if (held) {
      refused(item.nonce, "forbidden");
      return;
    }
    if (offline) return;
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
