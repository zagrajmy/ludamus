import { Cause, Effect, Option, Predicate } from "effect";
import * as Server from "foldkit/experimental/server";
import effectUiAssets from "virtual:zagrajmy/effect-ui-assets";

import { isPortedPanelPage } from "./client/effect-ui/pages/panel.js";
import { init } from "./client/init.js";
import { Flags } from "./client/model.js";
import type { PageFlags } from "./client/model.js";
import { view } from "./features/app.js";
import { withShellHead } from "./server/document.js";
import {
  EffectUiPage,
  renderEffectUiDocument,
} from "./server/effect-ui/render.js";
import type { RenderedPage } from "./server/effect-ui/render.js";
import {
  clearedFlashCookie,
  flashCookieHeader,
  hasFlashCookie,
} from "./server/flash.js";
import {
  respondWithSessionView,
  sessionViewRequestOf,
} from "./server/pages/event-session-view.js";
import {
  isProposeStepPath,
  respondToProposeStep,
} from "./server/pages/propose.js";
import { loadRequestContext } from "./server/request-context.js";
import { route } from "./server/router.js";
import { serverRuntime } from "./server/runtime.js";
import { loadShellFlags } from "./server/shell.js";

export { renderDocument } from "./server/document.js";

export const prerenderPaths: readonly string[] = [];

const pageHeaders = { "cache-control": "private, no-store", vary: "cookie" };

const plain = (status: number, body: string) =>
  Server.Responded(
    new Response(body, {
      headers: { "content-type": "text/plain; charset=utf-8" },
      status,
    })
  );

const effectUiPageOf = (flags: PageFlags) => {
  if (Predicate.isTagged(flags, "About")) {
    return Option.some(EffectUiPage.About({ flags: flags.flags }));
  }

  if (Predicate.isTagged(flags, "EventsFeed")) {
    return Option.some(EffectUiPage.EventsFeed({ flags: flags.flags }));
  }

  if (
    Predicate.isTagged(flags, "Panel") &&
    isPortedPanelPage(flags.flags.page) &&
    Option.isSome(flags.flags.chrome.currentEvent)
  ) {
    return Option.some(
      EffectUiPage.Panel({
        chrome: flags.flags.chrome,
        page: flags.flags.page,
      })
    );
  }

  if (Predicate.isTagged(flags, "EnrollPage")) {
    return Option.some(EffectUiPage.EnrollPage({ flags: flags.flags }));
  }

  if (Predicate.isTagged(flags, "OfferPage")) {
    return Option.some(EffectUiPage.OfferPage({ flags: flags.flags }));
  }

  if (Predicate.isTagged(flags, "ProposalAccept")) {
    return Option.some(EffectUiPage.ProposalAccept({ flags: flags.flags }));
  }

  if (Predicate.isTagged(flags, "Landing")) {
    return Option.some(EffectUiPage.Landing({ flags: flags.flags }));
  }

  if (Predicate.isTagged(flags, "ContentPage")) {
    return Option.some(EffectUiPage.ContentPage({ flags: flags.flags }));
  }

  if (Predicate.isTagged(flags, "NotFound")) {
    return Option.some(EffectUiPage.NotFound({ flags: flags.flags }));
  }

  if (Predicate.isTagged(flags, "NotPorted")) {
    return Option.some(EffectUiPage.NotPorted({ flags: flags.flags }));
  }

  if (Predicate.isTagged(flags, "EventPage")) {
    return Option.some(EffectUiPage.EventPage({ flags: flags.flags }));
  }

  if (Predicate.isTagged(flags, "Propose")) {
    return Option.some(EffectUiPage.Propose({ flags: flags.flags }));
  }

  return Option.none<RenderedPage>();
};

const renderPageEffect = Effect.fn("renderPage")(
  function* renderPageEffect(request: Request) {
    if (
      request.method === "POST" &&
      isProposeStepPath(new URL(request.url).pathname)
    ) {
      return Server.Responded(
        yield* respondToProposeStep(yield* loadRequestContext(request))
      );
    }

    const sessionView = sessionViewRequestOf(new URL(request.url).pathname);

    if (request.method === "POST" && Option.isSome(sessionView)) {
      return Server.Responded(
        yield* respondWithSessionView(
          yield* loadRequestContext(request),
          sessionView.value
        )
      );
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      return Server.Responded(
        new Response(null, { headers: { allow: "GET, HEAD" }, status: 405 })
      );
    }

    const context = yield* loadRequestContext(request);
    const routed = yield* route(context);

    if (Predicate.isTagged(routed, "Redirect")) {
      const headers = new Headers({ location: routed.location });

      if (routed.flashes !== undefined && routed.flashes.length > 0) {
        headers.append("set-cookie", flashCookieHeader(routed.flashes));
      }

      return Server.Responded(
        new Response(null, { headers, status: routed.status })
      );
    }

    const shell = yield* loadShellFlags(context);

    const headers = hasFlashCookie(request)
      ? { ...pageHeaders, "set-cookie": clearedFlashCookie }
      : pageHeaders;

    const effectUiPage = effectUiPageOf(routed.flags);

    if (Option.isSome(effectUiPage)) {
      const document = yield* renderEffectUiDocument({
        assets: effectUiAssets,
        page: effectUiPage.value,
        shell,
      });

      return Server.Responded(
        new Response(document, {
          headers: { ...headers, "content-type": "text/html; charset=utf-8" },
          status: routed.status,
        })
      );
    }

    const flags: Flags = { page: routed.flags, shell };

    const application = yield* Server.renderToString(
      { Flags, init, routing: {}, view },
      { flags, url: request.url }
    );

    return Server.Rendered(withShellHead(application, flags), {
      headers,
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

// @effect-diagnostics-next-line asyncFunction:off -- Foldkit awaits the Web request boundary.
export const renderPage = async (
  request: Request
): Promise<Server.EntryResult> =>
  await serverRuntime.runPromise(safely(request));
