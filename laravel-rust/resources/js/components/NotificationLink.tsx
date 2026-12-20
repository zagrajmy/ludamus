import { useEffect, useState } from "react";

import type { Notification } from "../generated/Notification";

import { DialogCloseButton } from "../tessera/Button";
import { Dialog } from "../tessera/Dialog";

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
  const [item, setItem] = useState<Notification | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const show = (event: Event) => {
      setItem((event as CustomEvent<Notification>).detail);
      setOpen(true);
    };
    window.addEventListener(OPEN_EVENT, show);
    return () => {
      window.removeEventListener(OPEN_EVENT, show);
    };
  }, []);
  return (
    <Dialog
      id={OVERLAY_ID}
      open={open}
      onClose={() => setOpen(false)}
      labelledBy="notification-overlay-title"
      capped
      className="max-w-lg w-[calc(100%-1rem)]"
    >
      {item !== null && (
        <>
          <div className="px-6 py-4 border-b border-border flex items-start justify-between gap-3 shrink-0">
            <h3
              id="notification-overlay-title"
              className="min-w-0 wrap-break-word text-lg font-semibold text-foreground"
            >
              {item.title}
            </h3>
            <DialogCloseButton dialogId={OVERLAY_ID} onClick={() => setOpen(false)} />
          </div>
          {item.body !== "" && (
            <div className="px-6 py-5 overflow-y-auto text-foreground-secondary whitespace-pre-line">
              {item.body}
            </div>
          )}
        </>
      )}
    </Dialog>
  );
}
