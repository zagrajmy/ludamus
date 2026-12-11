import { Effect, Option, Schema } from "effect";

import { SessionView } from "../../client/event-page/flags.js";
import type { RequestContext } from "../request-context.js";
import { loadEventSession } from "./event-page.js";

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

const encodeSessionView = Schema.encodeEffect(Schema.toCodecJson(SessionView));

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
    const session = yield* loadEventSession(context, request);

    if (Option.isNone(session)) {
      yield* Effect.logInfo("Session view not found", request);

      return notFound();
    }

    const body = yield* encodeSessionView(session.value).pipe(Effect.orDie);

    return Response.json(body, { headers: jsonHeaders });
  }
);
