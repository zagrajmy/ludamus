import { Effect } from "effect";

const ASSET_EXTENSIONS = new Set([
  "avif",
  "bmp",
  "cjs",
  "css",
  "csv",
  "eot",
  "gif",
  "gz",
  "ico",
  "jpeg",
  "jpg",
  "js",
  "json",
  "map",
  "mjs",
  "mp3",
  "mp4",
  "ogg",
  "otf",
  "pdf",
  "png",
  "svg",
  "ttf",
  "txt",
  "wasm",
  "wav",
  "webm",
  "webmanifest",
  "webp",
  "woff",
  "woff2",
  "xml",
  "zip",
]);

const SUBRESOURCE_DESTINATIONS = new Set([
  "audio",
  "audioworklet",
  "embed",
  "font",
  "image",
  "manifest",
  "object",
  "paintworklet",
  "script",
  "serviceworker",
  "sharedworker",
  "style",
  "track",
  "video",
  "worker",
  "xslt",
]);

const HTML_SPECIFICITY = new Map([
  ["*/*", 1],
  ["text/*", 2],
  ["text/html", 3],
]);

const pathnameOf = (request: Request) => {
  const { pathname } = new URL(request.url);

  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
};

const isNegotiated = (request: Request) => {
  const method = request.method.toUpperCase();

  return (
    (method === "GET" || method === "HEAD") &&
    !["", "index.html"].includes(
      pathnameOf(request)
        .replaceAll("\\", "/")
        .split("/")
        .filter((segment) => segment !== "" && segment !== ".")
        .join("/")
        .toLowerCase()
    )
  );
};

const qualityOf = (parameters: readonly string[]) => {
  const quality = parameters
    .map((parameter) => parameter.trim().toLowerCase())
    .find((parameter) => parameter.startsWith("q="));

  const value = Number(quality?.slice(2) ?? 1);

  return Number.isNaN(value) ? 1 : value;
};

const acceptsHtml = (header: string | null) => {
  if (header === null || header.trim() === "") {
    return true;
  }

  let specificity = 0;
  let quality = 0;

  for (const range of header.split(",")) {
    const [mediaType = "", ...parameters] = range.split(";");
    const rank = HTML_SPECIFICITY.get(mediaType.trim().toLowerCase()) ?? 0;

    if (rank > specificity) {
      specificity = rank;
      quality = qualityOf(parameters);
    }
  }

  return specificity > 0 && quality > 0;
};

const varyWith = (existing: string | null, fields: readonly string[]) => {
  const tokens = (existing ?? "")
    .split(",")
    .map((token) => token.trim())
    .filter((token) => token !== "");

  const lowered = new Set(tokens.map((token) => token.toLowerCase()));

  return lowered.has("*")
    ? "*"
    : [
        ...tokens,
        ...fields.filter((field) => !lowered.has(field.toLowerCase())),
      ].join(", ");
};

const notFound = (vary: readonly string[]) =>
  new Response(null, {
    headers: vary.length === 0 ? {} : { vary: vary.join(", ") },
    status: 404,
  });

export const refusalFor = (request: Request) => {
  if (!isNegotiated(request)) {
    return null;
  }

  const lastSegment = pathnameOf(request).split("/").pop() ?? "";
  const dot = lastSegment.lastIndexOf(".");

  if (
    dot > 0 &&
    ASSET_EXTENSIONS.has(lastSegment.slice(dot + 1).toLowerCase())
  ) {
    return notFound([]);
  }

  if (
    SUBRESOURCE_DESTINATIONS.has(
      (request.headers.get("sec-fetch-dest") ?? "").trim().toLowerCase()
    )
  ) {
    return notFound(["Sec-Fetch-Dest"]);
  }

  return acceptsHtml(request.headers.get("accept"))
    ? null
    : notFound(["Accept", "Sec-Fetch-Dest"]);
};

export const negotiatedVary = (request: Request, response: Response) => {
  if (!isNegotiated(request)) {
    return response;
  }

  const headers = new Headers(response.headers);
  headers.set(
    "vary",
    varyWith(headers.get("vary"), ["Accept", "Sec-Fetch-Dest"])
  );

  return new Response(response.body, {
    headers,
    status: response.status,
    statusText: response.statusText,
  });
};

export const headResponse = (response: Response) =>
  Effect.promise(() => response.body?.cancel() ?? Promise.resolve()).pipe(
    Effect.as(
      new Response(null, {
        headers: response.headers,
        status: response.status,
      })
    )
  );
