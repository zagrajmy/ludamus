import { useEffect, useRef } from "react";

type Redialable = {
  addEventListener: {
    (type: "close", listener: (event: { code: number }) => void): void;
    (type: "open", listener: () => void): void;
  };
  reconnect: () => void;
  removeEventListener: {
    (type: "close", listener: (event: { code: number }) => void): void;
    (type: "open", listener: () => void): void;
  };
};

type CloseRules = {
  onPassClosed: () => void;
  onRefused?: () => Promise<boolean>;
};

export const REDIAL_BY_HAND = { shouldReconnectOnClose: () => false };

const FIRST_WAIT_MS = 1000;
const LONGEST_WAIT_MS = 2 * 60 * 60 * 1000;
const SETTLED_MS = 5000;

type CloseKind = "dropped" | "final" | "pass" | "refused";

const KNOWN_CLOSES = new Map<number, CloseKind>([
  [1008, "final"],
  [4401, "pass"],
  [4403, "pass"],
  [4404, "refused"],
]);

const closeKind = (code: number) =>
  KNOWN_CLOSES.get(code) ?? (code >= 4000 && code <= 4999 ? "final" : "dropped");

const stayOut = () => Promise.resolve(false);

export function useRedial(socket: Redialable, { onPassClosed, onRefused = stayOut }: CloseRules) {
  const rules = useRef({ onPassClosed, onRefused });
  useEffect(() => {
    rules.current = { onPassClosed, onRefused };
  });
  useEffect(() => {
    let active = true;
    let failures = 0;
    let openedAt: number | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const dial = () => {
      timer = undefined;
      socket.reconnect();
    };
    const later = () => {
      if (!active) return;
      clearTimeout(timer);
      timer = setTimeout(dial, Math.min(FIRST_WAIT_MS * 2 ** failures, LONGEST_WAIT_MS));
      failures += 1;
    };
    const afterClose: Record<CloseKind, () => void> = {
      dropped: later,
      final: () => null,
      pass: () => rules.current.onPassClosed(),
      refused: () =>
        void rules.current.onRefused().then((member) => {
          if (member) later();
        }),
    };
    const opened = () => {
      openedAt = Date.now();
    };
    const closed = (event: { code: number }) => {
      if (openedAt !== null && Date.now() - openedAt >= SETTLED_MS) failures = 0;
      openedAt = null;
      afterClose[closeKind(event.code)]();
    };
    const back = () => {
      if (timer === undefined || document.visibilityState !== "visible") return;
      clearTimeout(timer);
      dial();
    };
    socket.addEventListener("open", opened);
    socket.addEventListener("close", closed);
    document.addEventListener("visibilitychange", back);
    globalThis.addEventListener("online", back);
    return () => {
      active = false;
      clearTimeout(timer);
      socket.removeEventListener("open", opened);
      socket.removeEventListener("close", closed);
      document.removeEventListener("visibilitychange", back);
      globalThis.removeEventListener("online", back);
    };
  }, [socket]);
}
