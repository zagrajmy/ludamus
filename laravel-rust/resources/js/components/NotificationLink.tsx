import { useEffect, useRef, useState } from "react";

import type { Notification } from "../generated/Notification";

import { useT } from "../i18n";

const OPEN_EVENT = "notification:open";
const OVERLAY_ID = "notification-overlay";

/** One notification as a link. A notification without a destination opens in the overlay,
 * in place: it has no address of its own (Django's `notifications.ts`). `children` replaces
 * the bell's title and body. */
export function NotificationLink({
  item,
  className,
  children,
}: {
  item: Notification;
  className: string;
  children?: React.ReactNode;
}) {
  const href = `/notifications/${item.id}/do/open`;
  const onClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (item.hasUrl || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    window.dispatchEvent(new CustomEvent<Notification>(OPEN_EVENT, { detail: item }));
    // NOTE: the open action marks it read; its redirect back is not needed here.
    void fetch(href, { credentials: "same-origin", redirect: "manual" }).catch(() => undefined);
  };
  return (
    <a
      href={href}
      className={className}
      onClick={onClick}
      aria-controls={item.hasUrl ? undefined : OVERLAY_ID}
      aria-haspopup={item.hasUrl ? undefined : "dialog"}
    >
      {children ?? (
        <>
          <span className="block font-medium text-foreground-primary">{item.title}</span>
          {item.body !== "" && (
            <span className="block text-xs mt-0.5 text-foreground-secondary line-clamp-2">
              {item.body}
            </span>
          )}
        </>
      )}
    </a>
  );
}

/** The one overlay the shell mounts for every notification link on the page. */
export function NotificationOverlay() {
  const { t } = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const [item, setItem] = useState<Notification | null>(null);
  useEffect(() => {
    const open = (event: Event) => {
      setItem((event as CustomEvent<Notification>).detail);
    };
    window.addEventListener(OPEN_EVENT, open);
    return () => {
      window.removeEventListener(OPEN_EVENT, open);
    };
  }, []);
  useEffect(() => {
    if (item !== null && ref.current !== null && !ref.current.open) ref.current.showModal();
  }, [item]);
  return (
    <dialog
      ref={ref}
      id={OVERLAY_ID}
      aria-labelledby="notification-overlay-title"
      className="m-auto w-full max-w-md rounded-2xl border border-border bg-bg-secondary p-6 text-foreground backdrop:bg-neutral-950/50"
      onClose={() => {
        setItem(null);
      }}
    >
      {item !== null && (
        <>
          <h2 id="notification-overlay-title" className="text-lg font-semibold">
            {item.title}
          </h2>
          <p className="mt-3 text-sm text-foreground-secondary whitespace-pre-line">{item.body}</p>
          <form method="dialog" className="mt-6 flex justify-end">
            <button type="submit" className="btn btn-secondary">
              {t("Close")}
            </button>
          </form>
        </>
      )}
    </dialog>
  );
}
