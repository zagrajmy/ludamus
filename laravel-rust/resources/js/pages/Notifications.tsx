import type { HistoryNotification } from "../generated/HistoryNotification";
import type { Pages } from "../generated/Pages";

import { CsrfField } from "../components/CsrfField";
import { bellOutline } from "../components/icons";
import { NotificationLink } from "../components/NotificationLink";
import { Pagination } from "../components/Pagination";
import { translator } from "../i18n";
import { Shell, type ShellProps, HEADER_TITLE } from "../layouts/Shell";
import { Button } from "../tessera/Button";
import { EmptyState } from "../tessera/EmptyState";
import { HiddenInput } from "../tessera/Input";

/** Django's `notifications/index.html`: the full history, reached from the bell's View all. */
export default function Notifications({
  shell,
  items,
  pages,
  fullPath,
}: {
  shell: ShellProps;
  items: HistoryNotification[];
  pages: Pages;
  fullPath: string;
}) {
  const { t } = translator(shell.locale);
  return (
    <Shell shell={shell} header={<h1 className={HEADER_TITLE}>{t("Notifications")}</h1>}>
      <div className="max-w-2xl w-full mx-auto">
        {items.length === 0 ? (
          <EmptyState
            icon={bellOutline}
            title={t("No notifications yet")}
            text={t("Anything that needs your attention will show up here.")}
          />
        ) : (
          <>
            <div className="flex justify-end mb-3">
              <form method="post" action="/notifications/do/mark-read">
                <CsrfField />
                <HiddenInput name="next" value={fullPath} />
                <Button variant="secondary" size="btn-sm">
                  {t("Mark all read")}
                </Button>
              </form>
            </div>
            <ul className="rounded-lg border border-border bg-bg-secondary divide-y divide-border overflow-hidden">
              {items.map((item) => (
                <li key={item.id}>
                  <NotificationLink
                    item={item}
                    className={`flex gap-3 px-4 py-3.5 transition-colors duration-150 hover:bg-bg-tertiary ${item.isRead ? "" : "bg-bg-tertiary/40"}`}
                  >
                    <span
                      className={`mt-1.5 shrink-0 size-2 rounded-full ${item.isRead ? "bg-transparent" : "bg-coral-500"}`}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1">
                      {!item.isRead && <span className="sr-only">{t("Unread")}</span>}
                      <span
                        className={`block text-foreground-primary ${item.isRead ? "font-medium" : "font-semibold"}`}
                      >
                        {item.title}
                      </span>
                      {item.body !== "" && (
                        <span className="block text-sm mt-0.5 line-clamp-2 text-foreground-secondary">
                          {item.body}
                        </span>
                      )}
                      <span className="block text-xs mt-1 text-foreground-muted">{item.sent}</span>
                    </span>
                  </NotificationLink>
                </li>
              ))}
            </ul>
          </>
        )}
        <Pagination pages={pages} path={shell.path} translate={translator(shell.locale)} />
      </div>
    </Shell>
  );
}
