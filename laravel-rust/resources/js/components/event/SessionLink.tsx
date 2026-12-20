import type { Session } from "./schedule";

import { useT } from "../../i18n";

/**
 * The link stretched over a row, tile or card. It is a real `?session=` link, so it works
 * without script and opens in a new tab; a plain click opens the dialog in place.
 */
export function SessionLink({
  session,
  onOpen,
  className,
  describedBy,
  base = "",
}: {
  session: Session;
  onOpen: (session: Session) => void;
  className: string;
  describedBy?: string;
  /** Django's `session_link_base`: the event page, when the link sits on another page. */
  base?: string;
}) {
  const { t } = useT();
  return (
    <a
      href={`${base}?session=${session.id}`}
      className={`session-link absolute inset-0 z-10 ${className}`}
      aria-haspopup={base === "" ? "dialog" : undefined}
      aria-controls={base === "" ? `session-${session.id}` : undefined}
      aria-label={t("Open details for %(title)s", { title: session.title })}
      aria-describedby={describedBy}
      onClick={(event) => {
        if (base !== "" || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) {
          return;
        }
        event.preventDefault();
        onOpen(session);
      }}
    >
      <span className="sr-only">{t("Open details for %(title)s", { title: session.title })}</span>
    </a>
  );
}
