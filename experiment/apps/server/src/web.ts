import { AppConfig } from "@zagrajmy/core";
import { Effect, FileSystem, Option, Path, Predicate, Schema } from "effect";
import {
  Headers,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
  HttpStaticServer,
  UrlParams,
} from "effect/http";

import {
  CSRF_COOKIE,
  CSRF_FIELD,
  CSRF_HEADER,
  newCsrfToken,
  writeOriginAdmitted,
} from "./access-policy.js";
import { isSameOrigin } from "./request-context.js";

export class WebBuildMissing extends Schema.TaggedError<
  WebBuildMissing,
  { readonly brand: unique symbol }
>()("WebBuildMissing", { cause: Schema.Defect(), location: Schema.String }) {
  override get message(): string {
    return `The web build is missing or unreadable at ${this.location}. Run \`pnpm --filter @zagrajmy/web run build\` in experiment/ first.`;
  }
}

const BuildManifest = Schema.Struct({
  client: Schema.String,
  schemaVersion: Schema.Literals([1]),
  server: Schema.String,
  serverEntry: Schema.String,
});

type FetchHandler = (request: Request) => Promise<Response>;

const FetchModule = Schema.Struct({
  default: Schema.Struct({
    fetch: Schema.declare((input): input is FetchHandler =>
      Predicate.isFunction(input)
    ),
  }),
});

const HOST_SETTLED_METHODS: ReadonlySet<string> = new Set([
  "CONNECT",
  "TRACE",
  "TRACK",
]);

const ALLOWED_METHODS = "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS";

const loadBuild = Effect.fn("Web.loadBuild")(function* loadBuild() {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const manifestUrl = yield* Effect.try({
    catch: (cause) =>
      new WebBuildMissing({ cause, location: "@zagrajmy/web/build-manifest" }),
    try: () => import.meta.resolve("@zagrajmy/web/build-manifest"),
  });

  const manifestPath = yield* path.fromFileUrl(new URL(manifestUrl));

  const manifest = yield* fileSystem.readFileString(manifestPath).pipe(
    Effect.flatMap(
      Schema.decodeUnknownEffect(Schema.fromJsonString(BuildManifest))
    ),
    Effect.mapError(
      (cause) => new WebBuildMissing({ cause, location: manifestPath })
    )
  );

  const root = path.resolve(
    path.dirname(manifestPath),
    path.relative(manifest.server, ".")
  );

  const entryPath = path.resolve(root, manifest.server, manifest.serverEntry);
  const entryUrl = yield* path.toFileUrl(entryPath);

  const loaded = yield* Effect.tryPromise({
    catch: (cause) => new WebBuildMissing({ cause, location: entryPath }),
    // oxlint-disable-next-line typescript/promise-function-async -- Effect.tryPromise takes the Promise thunk; an async wrapper would trip the asyncFunction diagnostic.
    try: () => import(entryUrl.href),
  }).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(FetchModule)),
    Effect.mapError(
      (cause) => new WebBuildMissing({ cause, location: entryPath })
    )
  );

  return {
    clientDirectory: path.resolve(root, manifest.client),
    fetch: loaded.default.fetch,
  };
});

const refusedMethod = HttpServerResponse.empty({
  headers: { allow: ALLOWED_METHODS },
  status: 405,
});

const badRequest = HttpServerResponse.empty({ status: 400 });

const forbidden = HttpServerResponse.empty({ status: 403 });

const CSRF_MAX_AGE_SECONDS = 31_449_600;

const csrfCookie = (token: string) =>
  `${CSRF_COOKIE}=${token}; Path=/; Max-Age=${CSRF_MAX_AGE_SECONDS}; HttpOnly; SameSite=Lax`;

const cookieValue = (header: string | undefined, name: string) =>
  Option.fromNullishOr(
    (header ?? "")
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${name}=`))
  ).pipe(Option.map((part) => part.slice(name.length + 1)));

const presentedCsrfToken = (request: Request) => {
  const header = request.headers.get(CSRF_HEADER);

  if (header !== null) {
    return Effect.succeedSome(header);
  }

  const type = request.headers.get("content-type") ?? "";

  if (!type.startsWith("application/x-www-form-urlencoded")) {
    return Effect.succeed(Option.none<string>());
  }

  return HttpServerRequest.fromWeb(request.clone()).urlParamsBody.pipe(
    Effect.map((params) => UrlParams.getFirst(params, CSRF_FIELD)),
    Effect.orElseSucceed(() => Option.none<string>())
  );
};

const fromWebWithBodyHeadersLast = (response: Response) => {
  const translated = HttpServerResponse.fromWeb(response);

  return HttpServerResponse.setBody(
    HttpServerResponse.empty({
      cookies: translated.cookies,
      headers: Headers.remove(
        Headers.remove(translated.headers, "content-type"),
        "content-length"
      ),
      status: translated.status,
      statusText: translated.statusText,
    }),
    translated.body
  );
};

export const webRoutes = HttpRouter.use(
  Effect.fn("Web.routes")(function* webRoutes(router) {
    const build = yield* loadBuild();
    const config = yield* AppConfig;

    const staticFiles = yield* HttpStaticServer.make({
      index: undefined,
      root: build.clientDirectory,
    });

    const render = Effect.fn("Web.render")(function* render(
      request: HttpServerRequest.HttpServerRequest
    ) {
      const host = request.headers.host ?? config.publicOrigin.host;
      const origin = `${config.publicOrigin.protocol}//${host}`;

      if (!URL.canParse(request.url, origin)) {
        return badRequest;
      }

      const target = new URL(request.url, origin);

      if (target.origin !== new URL(origin).origin) {
        return badRequest;
      }

      const signal = yield* Effect.abortSignal;
      const webRequest = yield* HttpServerRequest.toWeb(request, { signal });
      const cookieToken = cookieValue(request.headers.cookie, CSRF_COOKIE);

      if (
        request.method !== "GET" &&
        request.method !== "HEAD" &&
        !writeOriginAdmitted({
          cookieToken,
          presentedToken: yield* presentedCsrfToken(webRequest),
          sameOrigin: isSameOrigin(request.headers),
        })
      ) {
        return forbidden;
      }

      const issued = Option.isNone(cookieToken)
        ? Option.some(yield* newCsrfToken)
        : Option.none<string>();

      const forwarded = new Request(target, webRequest);

      if (Option.isSome(issued)) {
        forwarded.headers.set(
          "cookie",
          [request.headers.cookie, `${CSRF_COOKIE}=${issued.value}`]
            .filter(Predicate.isNotUndefined)
            .join("; ")
        );
      }

      const response = yield* Effect.promise(
        // oxlint-disable-next-line typescript/promise-function-async -- Effect.promise takes the Promise thunk of the Web fetch boundary; an async wrapper would trip the asyncFunction diagnostic.
        () => build.fetch(forwarded)
      );

      if (Option.isSome(issued)) {
        response.headers.append("set-cookie", csrfCookie(issued.value));
      }

      return fromWebWithBodyHeadersLast(response);
    });

    const handle = (request: HttpServerRequest.HttpServerRequest) => {
      if (HOST_SETTLED_METHODS.has(request.method.toUpperCase())) {
        return Effect.succeed(refusedMethod);
      }

      if (request.method === "GET" || request.method === "HEAD") {
        return staticFiles.pipe(
          Effect.catchTag("HttpServerError", () => render(request))
        );
      }

      return render(request);
    };

    yield* router.add("*", "/*", (request) =>
      handle(request).pipe(Effect.interruptible)
    );
  })
);
