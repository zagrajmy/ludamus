import type { SphereChromeRow } from "@zagrajmy/core/feed";
import { ShellStore } from "@zagrajmy/core/ports/shell-store";
import { Cause, Effect, Option, Predicate } from "effect";
import effectUiAssets from "virtual:zagrajmy/effect-ui-assets";

import { findRoute } from "./app/page.js";
import { routes } from "./app/routes.js";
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
import {
  respondWithSessionView,
  sessionViewRequestOf,
} from "./server/pages/event-session-view.js";
import {
  isPanelActionPath,
  respondToPanelAction,
} from "./server/pages/panel/actions.js";
import {
  isCategoryActionPath,
  respondToCategoryAction,
} from "./server/pages/panel/cfp-actions.js";
import {
  isProposeStepPath,
  respondToProposeStep,
} from "./server/pages/propose.js";
import { loadRequestContext, requestHost } from "./server/request-context.js";
import type { RequestContext } from "./server/request-context.js";
import type { Routed } from "./server/routed.js";
import { route } from "./server/router.js";
import { serverRuntime } from "./server/runtime.js";
import { loadShellFlags } from "./server/shell.js";

const formActionOf = (pathname: string) =>
  isCategoryActionPath(pathname)
    ? Option.some(respondToCategoryAction)
    : Option.none();

const pageHeaders = { "cache-control": "private, no-store", vary: "cookie" };

const plain = (status: number, body: string) =>
  new Response(body, {
    headers: { "content-type": "text/plain; charset=utf-8" },
    status,
  });

const renderPageEffect = Effect.fn("renderPage")(function* renderPageEffect(
  request: Request,
  sphere: SphereChromeRow
) {
  const app = findRoute(routes, request);

  if (Option.isSome(app)) {
    const served = yield* app.value(yield* loadRequestContext(request, sphere));

    if (Option.isSome(served)) {
      return served.value;
    }
  }

  if (
    request.method === "POST" &&
    isProposeStepPath(new URL(request.url).pathname)
  ) {
    return yield* respondToProposeStep(
      yield* loadRequestContext(request, sphere)
    );
  }

  if (
    request.method === "POST" &&
    isPanelActionPath(new URL(request.url).pathname)
  ) {
    return yield* respondToPanelAction(
      yield* loadRequestContext(request, sphere)
    );
  }

  const formAction = formActionOf(new URL(request.url).pathname);

  if (request.method === "POST" && Option.isSome(formAction)) {
    const context = yield* loadRequestContext(request, sphere);
    const answer = yield* formAction.value(context);

    return answer instanceof Response
      ? answer
      : yield* respondRouted({ context, request, routed: answer });
  }

  const sessionView = sessionViewRequestOf(new URL(request.url).pathname);

  if (request.method === "POST" && Option.isSome(sessionView)) {
    return yield* respondWithSessionView(
      yield* loadRequestContext(request, sphere),
      sessionView.value
    );
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, {
      headers: { allow: "GET, HEAD" },
      status: 405,
    });
  }

  const context = yield* loadRequestContext(request, sphere);

  return yield* respondRouted({
    context,
    request,
    routed: yield* route(context),
  });
});

const respondRouted = Effect.fn("respondRouted")(function* respondRouted(
  options: Readonly<{
    context: RequestContext;
    request: Request;
    routed: Routed;
  }>
) {
  const { context, request, routed } = options;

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
});

const failedSafely = (label: string) =>
  Effect.catchCause((cause: Cause.Cause<unknown>) =>
    Effect.logError(label, Cause.pretty(cause)).pipe(
      Effect.as(plain(500, "Something went wrong on our side."))
    )
  );

const respond = (request: Request, sphere: SphereChromeRow) =>
  renderPageEffect(request, sphere).pipe(
    failedSafely("renderPage failed"),
    Effect.filterOrElse(() => request.method !== "HEAD", headResponse),
    Effect.map((response) => negotiatedVary(request, response))
  );

const unknownHost = (host: string) => {
  const body = new TextEncoder().encode(
    `Not found: no sphere is served at ${host}.`
  );

  return new Response(body, {
    headers: {
      "content-length": String(body.byteLength),
      "content-type": "text/plain",
    },
    status: 404,
    statusText: "Not Found",
  });
};

const serve = Effect.fn("serve")(function* serve(request: Request) {
  const host = requestHost(request);
  const sphere = yield* (yield* ShellStore).sphereByDomain(host);

  if (Option.isNone(sphere)) {
    return unknownHost(host);
  }

  return yield* Option.match(Option.fromNullishOr(refusalFor(request)), {
    onNone: () => respond(request, sphere.value),
    onSome: Effect.succeed,
  });
}, failedSafely("serve failed"));

export default {
  fetch: (request: Request) => serverRuntime.runPromise(serve(request)),
};
