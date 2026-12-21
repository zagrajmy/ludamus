import { type CSSProperties, useEffect, useRef, useState } from "react";

import type { MultiselectOption as Option } from "../generated/MultiselectOption";
import type { TimetableFacilitatorOptions as Found } from "../generated/TimetableFacilitatorOptions";
import type { Translate } from "../i18n";

import { Icon } from "../components/Icon";
import { chevronDownMini } from "../components/icons";
import { Button } from "./Button";
import { INPUT_LOOK } from "./Input";

const DEBOUNCE_MS = 300;

type DepthVar = CSSProperties & Record<"--depth", number>;

/** filters.css indents an option row by its `--depth`, as Django's option rows. */
function depthStyle(depth: number): DepthVar {
  return { "--depth": depth };
}

/** Django's `normalizeText`: case and diacritics do not decide a match. */
const normalize = (text: string) =>
  text
    .normalize("NFD")
    .replaceAll(/\p{Diacritic}/gu, "")
    .toLowerCase();

type Props = {
  id: string;
  name: string;
  label: string;
  searchLabel: string;
  options: Option[];
  picked: number[];
  clearUrl: string;
  // Fetches the rows for each search; without it the whole list narrows in place.
  searchUrl?: string;
  t: Translate["t"];
};

/**
 * Django's `components/multiselect-filter.html`: a disclosure with search over checkbox
 * rows, applied by the enclosing form's submit rather than per tick.
 */
export function MultiselectFilter({
  id,
  name,
  label,
  searchLabel,
  options,
  picked,
  clearUrl,
  searchUrl,
  t,
}: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState(options);
  const [checked, setChecked] = useState(() => new Set(picked));
  const [found, setFound] = useState<{ hasMore: boolean; searched: boolean }>({
    hasMore: false,
    searched: false,
  });
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (event: Event) => {
      if (
        event instanceof KeyboardEvent
          ? event.key === "Escape"
          : !root.current?.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("click", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("click", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  useEffect(() => {
    if (searchUrl === undefined || query.trim() === "") return undefined;
    // An answer to an earlier search must not replace the rows of a later one.
    let superseded = false;
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ q: query.trim() });
      for (const value of checked) params.append(name, String(value));
      void fetch(`${searchUrl}?${params}`, {
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      })
        .then(async (response) => (response.ok ? ((await response.json()) as Found) : null))
        .then((result) => {
          if (result === null || superseded) return;
          setRows(result.options);
          setFound({ hasMore: result.hasMore, searched: result.searched });
        })
        .catch((error: unknown) => console.warn("Filter search did not reach the server.", error));
    }, DEBOUNCE_MS);
    return () => {
      superseded = true;
      clearTimeout(timer);
    };
    // NOTE: the ticks ride along with a search but do not start one.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [query, searchUrl, name]);
  const needle = normalize(query.trim());
  const shown = rows.filter(
    (row) =>
      searchUrl !== undefined ||
      needle === "" ||
      checked.has(row.value) ||
      normalize(row.label).includes(needle),
  );
  const toggle = (value: number) =>
    setChecked((current) => {
      const next = new Set(current);
      if (!next.delete(value)) next.add(value);
      return next;
    });
  let empty: string | null = null;
  if (shown.length === 0) {
    empty =
      searchUrl !== undefined && !found.searched
        ? t("Start typing to find someone.")
        : t("Nothing matches your search.");
  }
  return (
    <div ref={root} className="relative" data-menu data-multiselect-filter>
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen(!open)}
        className="filter-toggle inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-semibold border border-border whitespace-nowrap cursor-pointer bg-bg-secondary text-foreground-muted transition-[color,background-color,border-color,box-shadow] duration-150"
      >
        {label}
        {picked.length > 0 && (
          <span className="filter-badge is-visible min-w-5 h-5 px-1.5 rounded-full text-[0.6875rem] font-bold leading-5 text-center bg-primary text-white">
            {picked.length}
          </span>
        )}
        <Icon icon={chevronDownMini} className="size-4" />
      </button>
      <div data-menu-panel hidden={!open} className="absolute left-0 mt-1 z-40">
        <div className="w-72 max-w-[calc(100vw-2rem)] rounded-2xl border border-border bg-bg-secondary p-3 shadow-xl">
          <input
            type="text"
            id={`${id}-search`}
            value={query}
            placeholder={t("Search…")}
            aria-label={searchLabel}
            autoComplete="off"
            onChange={(event) => setQuery(event.currentTarget.value)}
            className={INPUT_LOOK}
          />
          <div
            id={`${id}-options`}
            role="group"
            aria-label={label}
            aria-live={searchUrl === undefined ? undefined : "polite"}
            className="mt-2 max-h-64 overflow-y-auto"
          >
            {shown.map((row) => (
              <label
                key={row.value}
                className="multiselect-option flex items-center gap-2 rounded-md py-2 pe-2 text-sm hover:bg-foreground/5"
                style={depthStyle(row.depth)}
              >
                <input
                  type="checkbox"
                  name={name}
                  value={row.value}
                  aria-label={row.label}
                  checked={checked.has(row.value)}
                  onChange={() => toggle(row.value)}
                  className="size-4 rounded border-border"
                />
                <span className="min-w-0 wrap-anywhere">
                  <span className="block text-foreground">{row.label}</span>
                  {row.meta !== "" && (
                    <span className="block text-xs text-foreground-muted">{row.meta}</span>
                  )}
                </span>
              </label>
            ))}
            {empty !== null && <p className="py-2 text-sm text-foreground-muted">{empty}</p>}
            {found.hasMore && (
              <p className="pt-2 text-xs text-foreground-muted">
                {t("More matches than fit — keep typing to narrow them.")}
              </p>
            )}
          </div>
          <div className="mt-3 flex items-center justify-between gap-2">
            <a
              href={clearUrl}
              className={`text-sm text-foreground-muted underline underline-offset-3 hover:no-underline${picked.length > 0 ? "" : " invisible"}`}
            >
              {t("Clear")}
            </a>
            <Button type="submit" size="sm">
              {t("Apply filters")}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
