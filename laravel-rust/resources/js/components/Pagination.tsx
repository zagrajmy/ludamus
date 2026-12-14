import type { Pages } from "../generated/Pages";
import type { Translate } from "../i18n";

/** Django's `querystring` tag: this page's address with some parameters replaced. */
const withQuery = (path: string, changes: Record<string, number>): string => {
  const url = new URL(path, "http://localhost");
  for (const [name, value] of Object.entries(changes)) url.searchParams.set(name, String(value));
  return `${url.pathname}?${url.searchParams.toString()}`;
};

/** Django's `components/_pagination.html`: where the page is, how many per page, and the way on. */
export function Pagination({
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
