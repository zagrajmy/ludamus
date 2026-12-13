import type { Notification } from "../generated/Notification";
import type { Pages } from "../generated/Pages";

import { NotificationLink } from "../components/NotificationLink";
import { type Translate, translator } from "../i18n";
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

/** Django's `querystring` tag: this page's address with some parameters replaced. */
const withQuery = (path: string, changes: Record<string, number>): string => {
  const url = new URL(path, "http://localhost");
  for (const [name, value] of Object.entries(changes)) url.searchParams.set(name, String(value));
  return `${url.pathname}?${url.searchParams.toString()}`;
};

/** Django's `components/_pagination.html`: where the page is, how many per page, and the way on. */
function Pagination({
  pages,
  path,
  translate: { t },
}: {
  pages: Pages;
  path: string;
  translate: Translate;
}) {
  if (pages.total <= (pages.sizes[0] ?? 0)) return null;
  return (
    <div className="flex items-center justify-between mt-4 text-sm">
      <span className="text-foreground-muted">
        {t("Page %(page)s of %(total)s", { page: pages.number, total: pages.count })}
      </span>
      <div className="flex items-center gap-3">
        <label className="flex items-center gap-2 text-foreground-muted">
          {t("Per page:")}
          <select
            className="text-sm rounded-lg border border-border bg-bg-secondary px-2 py-1 text-foreground"
            value={withQuery(path, { page_size: pages.perPage, page: 1 })}
            onChange={(event) => globalThis.location.assign(event.currentTarget.value)}
          >
            {pages.sizes.map((size) => (
              <option key={size} value={withQuery(path, { page_size: size, page: 1 })}>
                {size}
              </option>
            ))}
          </select>
        </label>
        {pages.number > 1 && (
          <a
            href={withQuery(path, { page_size: pages.perPage, page: pages.number - 1 })}
            className="btn btn-secondary text-sm"
          >
            {t("Previous")}
          </a>
        )}
        {pages.number < pages.count && (
          <a
            href={withQuery(path, { page_size: pages.perPage, page: pages.number + 1 })}
            className="btn btn-secondary text-sm"
          >
            {t("Next")}
          </a>
        )}
      </div>
    </div>
  );
}
