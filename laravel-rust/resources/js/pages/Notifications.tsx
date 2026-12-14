import type { Notification } from "../generated/Notification";
import type { Pages } from "../generated/Pages";

import { NotificationLink } from "../components/NotificationLink";
import { Pagination } from "../components/Pagination";
import { translator } from "../i18n";
import { Shell, type ShellProps } from "../layouts/Shell";

/** Django's `notifications/index.html`: the full history, reached from the bell's View all. */
export default function Notifications({
  shell,
  items,
  pages,
}: {
  shell: ShellProps;
  items: Notification[];
  pages: Pages;
}) {
  const { t } = translator(shell.locale);
  return (
    <Shell shell={shell}>
      <div className="max-w-2xl mx-auto w-full pt-4">
        <h1 className="text-2xl font-bold mb-4">{t("Notifications")}</h1>
        {items.length === 0 ? (
          <p className="text-sm text-foreground-secondary">{t("No notifications yet.")}</p>
        ) : (
          <div className="rounded-2xl border border-border bg-bg-secondary overflow-hidden">
            {items.map((item) => (
              <NotificationLink
                key={item.id}
                item={item}
                className={`block px-4 py-3 text-sm border-b last:border-b-0 border-border hover:bg-bg-tertiary ${item.isRead ? "" : "bg-bg-tertiary/40"}`}
              />
            ))}
          </div>
        )}
        <Pagination pages={pages} path={shell.path} translate={translator(shell.locale)} />
      </div>
    </Shell>
  );
}
