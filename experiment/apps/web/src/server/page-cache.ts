import { SESSION_COOKIE } from "@zagrajmy/auth/session-resolver";
import { readDataVersion } from "@zagrajmy/database/data-version";
import { Clock, Effect, Option } from "effect";

import { FLASH_COOKIE } from "./flash.js";

const PAGE_CACHE_LIMIT = 64;

const FRESH_FOR_MILLIS = 1000;

const CACHED_PATH = /^\/event\/[^/]+\/$/u;

type Stored = Readonly<{
  body: string;
  headers: readonly (readonly [string, string])[];
  renderedAt: number;
  status: number;
  version: string;
}>;

const pages = new Map<string, Stored>();

const cookieNames = (header: string) =>
  header
    .split(";")
    .map((pair) => pair.trim().split("=", 1)[0] ?? "")
    .filter((name) => name !== "");

const carriesViewerState = (cookieHeader: string) =>
  cookieNames(cookieHeader).some(
    (name) => name === SESSION_COOKIE || name === FLASH_COOKIE
  );

export const pageCacheKeyOf = (request: Request): Option.Option<string> => {
  const url = new URL(request.url);
  const cookie = request.headers.get("cookie") ?? "";

  if (
    request.method !== "GET" ||
    !CACHED_PATH.test(url.pathname) ||
    carriesViewerState(cookie)
  ) {
    return Option.none();
  }

  return Option.some(
    JSON.stringify([
      request.headers.get("host") ?? url.host,
      url.protocol,
      url.pathname,
      url.search,
      cookie,
      request.headers.get("accept-language") ?? "",
      request.headers.get("accept") ?? "",
      request.headers.get("sec-fetch-dest") ?? "",
    ])
  );
};

const responseOf = (stored: Stored) =>
  new Response(stored.body, {
    headers: stored.headers.map(([name, value]) => [name, value]),
    status: stored.status,
  });

const remember = (key: string, stored: Stored) => {
  if (pages.size >= PAGE_CACHE_LIMIT) {
    pages.clear();
  }

  pages.set(key, stored);
};

export const cachedPage = Effect.fn("PageCache.cachedPage")(
  function* cachedPage<E, R>(
    key: string,
    render: Effect.Effect<Response, E, R>
  ) {
    const version = yield* readDataVersion();
    const now = yield* Clock.currentTimeMillis;
    const known = pages.get(key);

    if (
      known !== undefined &&
      known.version === version &&
      now >= known.renderedAt &&
      now - known.renderedAt < FRESH_FOR_MILLIS
    ) {
      return responseOf(known);
    }

    const response = yield* render;

    if (response.status !== 200 || response.headers.has("set-cookie")) {
      return response;
    }

    const stored: Stored = {
      body: yield* Effect.promise(async () => await response.text()),
      headers: [...response.headers.entries()],
      renderedAt: now,
      status: response.status,
      version,
    };

    remember(key, stored);

    return responseOf(stored);
  }
);
