import { Effect, Option, Schema } from "effect";

import { SessionView } from "../../client/event-page/flags.js";
import type { RequestContext } from "../request-context.js";
import { loadEventPage } from "./event-page.js";

const SESSION_VIEW_PATH =
  /^\/event\/(?<slug>[^/]+)\/session\/(?<id>\d+)\/view\/$/u;

export type SessionViewRequest = Readonly<{ sessionId: number; slug: string }>;

export const sessionViewRequestOf = (
  pathname: string
): Option.Option<SessionViewRequest> => {
  const groups = SESSION_VIEW_PATH.exec(pathname)?.groups;

  return groups?.slug === undefined || groups.id === undefined
    ? Option.none()
    : Option.some({
        sessionId: Number(groups.id),
        slug: decodeURIComponent(groups.slug),
      });
};

const encodeSessionView = Schema.encodeSync(Schema.toCodecJson(SessionView));

const jsonHeaders = {
  "cache-control": "private, no-store",
  vary: "cookie",
};

const notFound = () =>
  Response.json(
    { error: "Session not found." },
    { headers: jsonHeaders, status: 404 }
  );

export const respondWithSessionView = Effect.fn("EventSessionView.respond")(
  function* respondWithSessionView(
    context: RequestContext,
    request: SessionViewRequest
  ) {
    const flags = yield* loadEventPage(context, request.slug);

    const session = flags.pipe(
      Option.flatMap((page) =>
        Option.fromNullishOr(
          page.sessions.find((candidate) => candidate.id === request.sessionId)
        )
      )
    );

    if (Option.isNone(session)) {
      yield* Effect.logInfo("Session view not found", request);

      return notFound();
    }

    return Response.json(encodeSessionView(session.value), {
      headers: jsonHeaders,
    });
  }
);
