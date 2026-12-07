import { Cause, Effect, Option, Predicate } from "effect";
import effectUiAssets from "virtual:zagrajmy/effect-ui-assets";

import { renderEffectUiDocument } from "./server/effect-ui/render.js";
import {
  clearedFlashCookie,
  flashCookieHeader,
  hasFlashCookie,
} from "./server/flash.js";
import {
  headResponse,
  negotiatedVary,
  refusalFor,
} from "./server/negotiation.js";
import { cachedPage, pageCacheKeyOf } from "./server/page-cache.js";
import {
  respondWithSessionView,
  sessionViewRequestOf,
} from "./server/pages/event-session-view.js";
import {
  isPanelActionPath,
  respondToPanelAction,
} from "./server/pages/panel/actions.js";
import {
  isProposeStepPath,
  respondToProposeStep,
} from "./server/pages/propose.js";
import { loadRequestContext } from "./server/request-context.js";
import { route } from "./server/router.js";
import { serverRuntime } from "./server/runtime.js";
import { loadShellFlags } from "./server/shell.js";

const pageHeaders = { "cache-control": "private, no-store", vary: "cookie" };

const plain = (status: number, body: string) =>
  new Response(body, {
    headers: { "content-type": "text/plain; charset=utf-8" },
    status,
  });

const renderPageEffect = Effect.fn("renderPage")(
  function* renderPageEffect(request: Request) {
    if (
      request.method === "POST" &&
      isProposeStepPath(new URL(request.url).pathname)
    ) {
      return yield* respondToProposeStep(yield* loadRequestContext(request));
    }

    if (
      request.method === "POST" &&
      isPanelActionPath(new URL(request.url).pathname)
    ) {
      return yield* respondToPanelAction(yield* loadRequestContext(request));
    }

    const sessionView = sessionViewRequestOf(new URL(request.url).pathname);

    if (request.method === "POST" && Option.isSome(sessionView)) {
      return yield* respondWithSessionView(
        yield* loadRequestContext(request),
        sessionView.value
      );
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response(null, {
        headers: { allow: "GET, HEAD" },
        status: 405,
      });
    }

    const context = yield* loadRequestContext(request);
    const routed = yield* route(context);

    if (Predicate.isTagged(routed, "Redirect")) {
      const headers = new Headers({ location: routed.location });

      if (routed.flashes !== undefined && routed.flashes.length > 0) {
        headers.append("set-cookie", flashCookieHeader(routed.flashes));
      }

      return new Response(null, { headers, status: routed.status });
    }

    const shell = yield* loadShellFlags(context);

    const headers = hasFlashCookie(request)
      ? { ...pageHeaders, "set-cookie": clearedFlashCookie }
      : pageHeaders;

    const document = yield* renderEffectUiDocument({
      assets: effectUiAssets,
      page: routed.page,
      shell,
    });

    return new Response(document, {
      headers: { ...headers, "content-type": "text/html; charset=utf-8" },
      status: routed.status,
    });
  },
  Effect.catchTag("UnknownSphere", (unknownSphere) =>
    Effect.succeed(plain(404, unknownSphere.message))
  )
);

const safely = (request: Request) =>
  renderPageEffect(request).pipe(
    Effect.catchCause((cause) =>
      Effect.logError("renderPage failed", Cause.pretty(cause)).pipe(
        Effect.as(plain(500, "Something went wrong on our side."))
      )
    )
  );

const served = (request: Request) =>
  Option.match(pageCacheKeyOf(request), {
    onNone: () => safely(request),
    onSome: (key) =>
      cachedPage(key, safely(request)).pipe(
        Effect.catchCause((cause) =>
          Effect.logError("page cache failed", Cause.pretty(cause)).pipe(
            Effect.andThen(safely(request))
          )
        )
      ),
  });

const respond = (request: Request) =>
  served(request).pipe(
    Effect.filterOrElse(() => request.method !== "HEAD", headResponse),
    Effect.map((response) => negotiatedVary(request, response))
  );

export default {
  fetch: (request: Request) =>
    serverRuntime.runPromise(
      Option.fromNullishOr(refusalFor(request)).pipe(
        Option.match({
          onNone: () => respond(request),
          onSome: Effect.succeed,
        })
      )
    ),
};
