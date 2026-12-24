/** Query updates keyed by param name; null or "" deletes the param. */
type SearchParamUpdates = ReadonlyMap<string, string | null>;

const withUpdates = (url: URL, updates: SearchParamUpdates) => {
  for (const [name, value] of updates) {
    if (value === null || value === "") url.searchParams.delete(name);
    else url.searchParams.set(name, value);
  }
  return url;
};

/** Mirror `updates` into the address bar, leaving params outside it alone. */
const replaceSearchParams = (updates: SearchParamUpdates) => {
  const url = withUpdates(new URL(globalThis.location.href), updates);
  if (url.href === globalThis.location.href) return;
  globalThis.history.replaceState(globalThis.history.state, "", url);
};

/** Apply `updates` to an href so a follow link carries the mirrored state. */
const hrefWithSearchParams = (href: string, updates: SearchParamUpdates) => {
  const url = withUpdates(new URL(href, globalThis.location.href), updates);
  return url.pathname + url.search + url.hash;
};

/**
 * Splice `carried` back into the address bar after a committed same-path
 * navigation, keeping every param the destination did not itself set.
 *
 * Trigger hrefs carry only their own param (`?session=5`), so a committed
 * one would silently cost every other feature its params — the mirror, the
 * view switcher's `?view=`. Capture `location.search` before the navigation
 * commits (a Navigation API intercept handler runs after) and call this once
 * the destination URL is in place.
 */
const restoreCarriedSearchParams = (carried: URLSearchParams) => {
  const url = new URL(globalThis.location.href);
  let restored = false;
  for (const [name, value] of carried) {
    if (url.searchParams.has(name)) continue;
    url.searchParams.set(name, value);
    restored = true;
  }
  if (restored) globalThis.history.replaceState(globalThis.history.state, "", url);
};

interface SearchParamCodec<T> {
  parse: (raw: string | null) => T;
  serialize: (value: T) => string | null;
}

const stringParam: SearchParamCodec<string> = {
  parse: (raw) => raw ?? "",
  serialize: (value) => value.trim() || null,
};

const stringListParam: SearchParamCodec<string[]> = {
  parse: (raw) => {
    if (!raw) return [];
    try {
      const values: unknown = JSON.parse(raw);
      return Array.isArray(values)
        ? [
            ...new Set(
              values.filter((value): value is string => typeof value === "string" && value !== ""),
            ),
          ]
        : [raw];
    } catch {
      return [raw];
    }
  },
  serialize: (values) => (values.length > 0 ? JSON.stringify(values) : null),
};

/** Presence flag: serialized as "1"; any non-empty raw value parses as on. */
const flagParam: SearchParamCodec<boolean> = {
  parse: (raw) => raw !== null && raw !== "",
  serialize: (value) => (value ? "1" : null),
};

/** Integer within [min, max]; anything else parses to null and drops. */
const intParam = (min: number, max: number) => {
  const codec: SearchParamCodec<number | null> = {
    parse: (raw) => {
      if (!raw?.trim()) return null;
      const value = Number(raw);
      return !Number.isInteger(value) || value < min || value > max ? null : value;
    },
    serialize: (value) => (value === null ? null : String(value)),
  };
  return codec;
};

export {
  flagParam,
  hrefWithSearchParams,
  intParam,
  replaceSearchParams,
  restoreCarriedSearchParams,
  type SearchParamCodec,
  stringListParam,
  stringParam,
};
