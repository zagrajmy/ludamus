import { SESSION_COOKIE } from "@zagrajmy/auth/session-resolver";
import { readDataVersion } from "@zagrajmy/database/data-version";
import { Clock, Effect, Option } from "effect";

import { FLASH_COOKIE } from "./flash.js";

const PAGE_CACHE_LIMIT = 64;

const FRESH_FOR_MILLIS = 1000;

const CACHED_PATH = /^\/event\/[^/]+\/$/u;

type Mode = "local" | "off" | "shared";

const modeOf = (value: string | undefined): Mode =>
  value === "local" || value === "shared" ? value : "off";

const mode = modeOf(process.env["PAGE_CACHE"]);

type Body = SharedArrayBuffer | string;

type Stored = Readonly<{
  body: Body;
  headers: readonly (readonly [string, string])[];
  renderedAt: number;
  status: number;
  version: string;
}>;

type Announced = Omit<Stored, "version"> & Readonly<{ key: string }>;

const pages = new Map<string, Stored>();

const counts = { hits: 0, received: 0, renders: 0 };

const versionSeen = { latest: "" };

const remember = (key: string, stored: Stored) => {
  if (pages.size >= PAGE_CACHE_LIMIT) {
    pages.clear();
  }

  pages.set(key, stored);
};

const channel =
  mode === "shared" ? new BroadcastChannel("zagrajmy-page-cache") : undefined;

if (channel !== undefined) {
  channel.addEventListener("message", (event: MessageEvent<Announced>) => {
    const { key, ...page } = event.data;

    counts.received += 1;
    remember(key, { ...page, version: versionSeen.latest });
  });
}

if (process.env["PAGE_CACHE_STATS"] !== undefined && mode !== "off") {
  setInterval(() => {
    console.error(
      `page-cache ${mode} renders=${counts.renders} hits=${counts.hits} received=${counts.received}`
    );
  }, 4000).unref();
}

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
    mode === "off" ||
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

const privateCopyOf = (shared: SharedArrayBuffer) =>
  new Uint8Array(new Uint8Array(shared));

const responseOf = (stored: Stored) =>
  new Response(
    typeof stored.body === "string" ? stored.body : privateCopyOf(stored.body),
    {
      headers: stored.headers.map(([name, value]) => [name, value]),
      status: stored.status,
    }
  );

const sharedBytesOf = (text: string) => {
  const encoded = new TextEncoder().encode(text);
  const shared = new SharedArrayBuffer(encoded.byteLength);

  new Uint8Array(shared).set(encoded);

  return shared;
};

export const cachedPage = Effect.fn("PageCache.cachedPage")(
  function* cachedPage<E, R>(
    key: string,
    render: Effect.Effect<Response, E, R>
  ) {
    const version = yield* readDataVersion();
    const now = yield* Clock.currentTimeMillis;
    const known = pages.get(key);

    versionSeen.latest = version;

    if (
      known !== undefined &&
      known.version === version &&
      now >= known.renderedAt &&
      now - known.renderedAt < FRESH_FOR_MILLIS
    ) {
      counts.hits += 1;

      return responseOf(known);
    }

    const response = yield* render;

    if (response.status !== 200 || response.headers.has("set-cookie")) {
      return response;
    }

    counts.renders += 1;

    const text = yield* Effect.promise(async () => await response.text());

    const page = {
      body: channel === undefined ? text : sharedBytesOf(text),
      headers: [...response.headers.entries()],
      renderedAt: now,
      status: response.status,
    };

    remember(key, { ...page, version });
    channel?.postMessage({ ...page, key } satisfies Announced);

    return responseOf({ ...page, version });
  }
);
