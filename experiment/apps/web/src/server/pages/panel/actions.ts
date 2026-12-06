import { restoreFacilitatorHandler } from "@zagrajmy/core/panel/facilitators";
import { Effect, Predicate } from "effect";

import type { FlashNote } from "../../flash.js";
import { flashCookieHeader } from "../../flash.js";
import type { RequestContext } from "../../request-context.js";
import { providePanelServices } from "./context.js";

const LOGIN_URL = "/crowd/login-required/";

const RESTORE_FACILITATOR =
  /^\/panel\/event\/(?<slug>[^/]+)\/facilitators\/(?<facilitator>[^/]+)\/do\/restore$/u;

export const isPanelActionPath = (pathname: string) =>
  RESTORE_FACILITATOR.test(pathname);

const isCrossSite = (request: Request) => {
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    return true;
  }

  const origin = request.headers.get("origin");

  if (origin === null) {
    return false;
  }

  return (
    !URL.canParse(origin) || new URL(origin).host !== new URL(request.url).host
  );
};

const redirect = (location: string, notes: readonly FlashNote[]) =>
  new Response(null, {
    headers: { location, "set-cookie": flashCookieHeader(notes) },
    status: 302,
  });

const isLocalPath = (candidate: string) =>
  candidate.startsWith("/") && !candidate.startsWith("//");

const postedNext = (form: FormData, fallback: string) => {
  const next = form.get("next");

  return Predicate.isString(next) && isLocalPath(next) ? next : fallback;
};

export const respondToPanelAction = Effect.fn("PanelActions.respond")(
  function* respondToPanelAction(context: RequestContext) {
    if (isCrossSite(context.request)) {
      return new Response(null, { status: 403 });
    }

    const match = RESTORE_FACILITATOR.exec(context.url.pathname);
    const eventSlug = decodeURIComponent(match?.groups?.slug ?? "");

    const facilitatorSlug = decodeURIComponent(
      match?.groups?.facilitator ?? ""
    );

    const { t } = context.translator;
    const list = `/panel/event/${eventSlug}/facilitators/`;

    const form = yield* Effect.tryPromise(
      async () => await context.request.formData()
    ).pipe(Effect.orElseSucceed(() => new FormData()));

    const back = postedNext(form, list);

    return yield* restoreFacilitatorHandler({
      eventSlug,
      facilitatorSlug,
    }).pipe(
      Effect.as(
        redirect(back, [{ level: "success", text: t("Facilitator restored.") }])
      ),
      Effect.catchTags({
        NotFound: () =>
          Effect.succeed(
            redirect(list, [
              { level: "error", text: t("Facilitator not found.") },
            ])
          ),
        PanelAccessDenied: (denied) =>
          Effect.succeed(
            denied.reason === "sign_in"
              ? redirect(`${LOGIN_URL}?next=${encodeURIComponent(back)}`, [])
              : redirect(denied.reason === "read_only" ? back : "/", [
                  {
                    level: "error",
                    text:
                      denied.reason === "read_only"
                        ? t(
                            "Your role can read the panel, but not make changes here."
                          )
                        : t(
                            "You don't have permission to access the backoffice panel."
                          ),
                  },
                ])
          ),
      }),
      providePanelServices(context)
    );
  }
);
