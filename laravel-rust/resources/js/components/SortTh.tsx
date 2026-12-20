import { Link } from "@inertiajs/react";

/** Django's `querystring sort=… page=None`: this address sorted another way, from its first page. */
const sortedHref = (path: string, sort: string): string => {
  const url = new URL(path, "http://localhost");
  url.searchParams.set("sort", sort);
  url.searchParams.delete("page");
  return `${url.pathname}?${url.searchParams.toString()}`;
};

const MARKS = { ascending: "▲", descending: "▼", none: "↕" } as const;

/** Django's `panel/parts/_sort_th.html`: a header that sorts its column and says which way. */
export function SortTh({
  column,
  label,
  sort,
  path,
}: {
  column: string;
  label: string;
  sort: string;
  path: string;
}) {
  const descending = `-${column}`;
  const state = sort === column ? "ascending" : sort === descending ? "descending" : "none";
  const unsorted = state === "none";
  return (
    <th
      scope="col"
      aria-sort={state}
      className="text-left text-xs font-medium text-foreground-muted uppercase tracking-wider"
    >
      <Link
        href={sortedHref(path, state === "ascending" ? descending : column)}
        className={
          unsorted
            ? "group flex items-center px-6 py-3 text-foreground-muted hover:text-foreground"
            : "flex items-center px-6 py-3 hover:text-foreground"
        }
      >
        {label}
        <span
          aria-hidden="true"
          className={unsorted ? "ml-1 opacity-40 group-hover:opacity-70" : "ml-1"}
        >
          {MARKS[state]}
        </span>
      </Link>
    </th>
  );
}
