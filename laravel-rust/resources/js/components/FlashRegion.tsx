import { usePage } from "@inertiajs/react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { useT } from "../i18n";
import { Pressable } from "../tessera/Button";
import { Icon } from "./Icon";
import {
  checkCircleOutline,
  exclamationTriangleOutline,
  informationCircleOutline,
  xMarkOutline,
} from "./icons";

type Level = "error" | "warning" | "success" | "info";
type Flash = Partial<Record<Level, string>>;
type Toast = { id: number; level: Level; text: string; mounted: boolean; closing: boolean };

const LEVELS = ["error", "warning", "success", "info"] as const;
const ALERT_CLASS = {
  error: "alert-danger",
  warning: "alert-warning",
  success: "alert-success",
  info: "alert-info",
} as const;

// NOTE: the numbers are Django's flash.ts, so a toast moves the same on both servers.
const AUTO_DISMISS_MS = 5000;
const EXIT_MS = 260;
const STACK_GAP = 8;
const VISIBLE_TOASTS = 3;

const sticky = (level: Level) => level === "error" || level === "warning";

const ICON = {
  error: exclamationTriangleOutline,
  warning: exclamationTriangleOutline,
  success: checkCircleOutline,
  info: informationCircleOutline,
} as const;

const PUSH_EVENT = "flash:push";

/**
 * Django's `pushFlash` (flash.ts): a toast raised by script, not by a visit. It goes to the
 * front of the stack, in front of the toasts already up, instead of replacing them.
 */
export const pushFlash = (level: "error" | "success", text: string): void => {
  document.dispatchEvent(new CustomEvent(PUSH_EVENT, { detail: { level, text } }));
};

const reducedMotion = () =>
  globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

function layout(region: HTMLElement, expanded: boolean) {
  const all = Array.from(region.querySelectorAll<HTMLElement>("[data-flash]"));
  const open = all.filter((toast) => toast.dataset.flashClosing !== "true");
  for (const toast of all) {
    if (toast.dataset.flashClosing === "true") {
      toast.style.transform =
        toast.dataset.flashFront === "true"
          ? "translateY(-100%) scale(0.98)"
          : "translateY(40%) scale(0.95)";
    }
  }
  if (open.length === 0) {
    region.style.height = "0px";
    return;
  }
  for (const toast of open) toast.style.height = "";
  const heights = open.map((toast) => toast.offsetHeight);
  const front = heights[0] ?? 0;
  let offset = 0;
  open.forEach((toast, index) => {
    const visible = index < VISIBLE_TOASTS;
    const height = heights[index] ?? front;
    toast.dataset.flashFront = String(index === 0);
    toast.dataset.flashVisible = String(visible);
    toast.style.zIndex = String(open.length - index);
    if (toast.dataset.flashMounted !== "true" || !visible) {
      toast.style.height = "";
      toast.style.transform = "";
    } else if (expanded) {
      toast.style.height = `${height}px`;
      toast.style.transform = `translateY(${offset}px) scale(1)`;
      offset += height + STACK_GAP;
    } else if (index === 0) {
      toast.style.height = `${height}px`;
      toast.style.transform = "translateY(0) scale(1)";
    } else {
      toast.style.height = `${front}px`;
      toast.style.transform = `translateY(${STACK_GAP * index}px) scale(${1 - index * 0.05})`;
    }
  });
  const shown = Math.min(open.length, VISIBLE_TOASTS);
  region.style.height = expanded
    ? `${Math.max(0, offset - STACK_GAP)}px`
    : `${front + STACK_GAP * (shown - 1)}px`;
}

/**
 * Django's toaster: flashes float over the page in a fixed stack and never move it. A success
 * leaves on its own unless it is being read; an error or warning stays until dismissed.
 */
export function FlashRegion() {
  const { t } = useT();
  const flash = usePage().flash as Flash;
  const region = useRef<HTMLDivElement>(null);
  const nextId = useRef(0);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const [expanded, setExpanded] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>(() =>
    LEVELS.flatMap((level) => {
      const text = flash[level];
      return text ? [{ id: nextId.current++, level, text, mounted: false, closing: false }] : [];
    }),
  );
  const seen = useRef(flash);

  useEffect(() => {
    if (seen.current === flash) return;
    seen.current = flash;
    const fresh = LEVELS.flatMap((level) => {
      const text = flash[level];
      return text ? [{ id: nextId.current++, level, text, mounted: false, closing: false }] : [];
    });
    // NOTE: Django renders a page's own messages only, so a visit that brings flashes replaces
    // the toasts of the page before it instead of stacking a second copy of the same message.
    if (fresh.length === 0) return;
    for (const timer of timers.current.values()) clearTimeout(timer);
    timers.current.clear();
    setToasts(fresh);
  }, [flash]);

  useEffect(() => {
    const push = (event: Event) => {
      const { level, text } = (event as CustomEvent<{ level: Level; text: string }>).detail;
      const toast = { id: nextId.current++, level, text, mounted: false, closing: false };
      setToasts((current) => [toast, ...current]);
    };
    document.addEventListener(PUSH_EVENT, push);
    return () => document.removeEventListener(PUSH_EVENT, push);
  }, []);

  const dismiss = useCallback((id: number) => {
    setToasts((current) =>
      current.map((toast) => (toast.id === id ? { ...toast, closing: true } : toast)),
    );
    setTimeout(
      () => setToasts((current) => current.filter((toast) => toast.id !== id)),
      reducedMotion() ? 0 : EXIT_MS,
    );
  }, []);

  const pause = useCallback((id: number) => {
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
  }, []);

  const start = useCallback(
    (toast: Toast) => {
      if (sticky(toast.level) || timers.current.has(toast.id)) return;
      timers.current.set(
        toast.id,
        setTimeout(() => dismiss(toast.id), AUTO_DISMISS_MS),
      );
    },
    [dismiss],
  );

  useEffect(() => {
    const waiting = toasts.filter((toast) => !toast.mounted);
    if (waiting.length === 0) return;
    const mount = () =>
      setToasts((current) =>
        current.map((toast) => (toast.mounted ? toast : { ...toast, mounted: true })),
      );
    if (reducedMotion()) {
      mount();
    } else {
      requestAnimationFrame(() => requestAnimationFrame(mount));
    }
    for (const toast of waiting) start(toast);
  }, [toasts, start]);

  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending.values()) clearTimeout(timer);
    };
  }, []);

  useLayoutEffect(() => {
    if (region.current) layout(region.current, expanded);
  }, [toasts, expanded]);

  return (
    <div
      ref={region}
      className="flash-region"
      role="region"
      aria-live="polite"
      aria-label={t("Notifications")}
      data-flash-expanded={expanded}
      onPointerEnter={() => setExpanded(true)}
      onPointerLeave={() => setExpanded(false)}
      onFocus={() => setExpanded(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setExpanded(false);
      }}
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`alert backdrop-blur-lg flex items-center ${ALERT_CLASS[toast.level]}`}
          data-flash={sticky(toast.level) ? "sticky" : "transient"}
          data-flash-mounted={toast.mounted}
          data-flash-closing={toast.closing}
          role={sticky(toast.level) ? "alert" : "status"}
          aria-live={sticky(toast.level) ? "assertive" : "polite"}
          onPointerEnter={() => pause(toast.id)}
          onPointerLeave={() => start(toast)}
          onFocus={() => pause(toast.id)}
          onBlur={() => start(toast)}
        >
          <Icon icon={ICON[toast.level]} className="w-5 h-5 mr-3 shrink-0" />
          <span className="text-sm" data-flash-text>
            {toast.text}
          </span>
          <Pressable
            data-flash-dismiss
            className="ml-auto pl-3 shrink-0 opacity-70 hover:opacity-100 transition-opacity cursor-pointer"
            aria-label={t("Dismiss")}
            onClick={() => dismiss(toast.id)}
          >
            <Icon icon={xMarkOutline} className="w-4 h-4" />
          </Pressable>
        </div>
      ))}
    </div>
  );
}
