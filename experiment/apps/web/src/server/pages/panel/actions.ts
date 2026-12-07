import { restoreFacilitatorHandler } from "@zagrajmy/core/panel/facilitators";
import type { PanelAccessDenied } from "@zagrajmy/core/panel/panel-access-denied";
import { Effect, Predicate } from "effect";

import type { FlashNote } from "../../flash.js";
import { flashCookieHeader } from "../../flash.js";
import { postedFormData } from "../../form-body.js";
import type { RequestContext } from "../../request-context.js";
import { providePanelServices } from "./context.js";

const LOGIN_URL = "/crowd/login-required/";

const RESTORE_FACILITATOR =
  /^\/panel\/event\/(?<slug>[^/]+)\/facilitators\/(?<facilitator>[^/]+)\/do\/restore$/u;

export const isPanelActionPath = (pathname: string) =>
  RESTORE_FACILITATOR.test(pathname);

export const isCrossSite = (request: Request) => {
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

export const redirect = (location: string, notes: readonly FlashNote[]) =>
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

export const refusedRedirect = (
  options: Readonly<{
    back: string;
    reason: PanelAccessDenied["reason"];
    t: RequestContext["translator"]["t"];
  }>
) => {
  const { back, reason, t } = options;

  if (reason === "sign_in") {
    return redirect(`${LOGIN_URL}?next=${encodeURIComponent(back)}`, []);
  }

  return redirect(reason === "read_only" ? back : "/", [
    {
      level: "error",
      text:
        reason === "read_only"
          ? t("Your role can read the panel, but not make changes here.")
          : t("You don't have permission to access the backoffice panel."),
    },
  ]);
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

    const form = yield* postedFormData(context.request);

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
          Effect.succeed(refusedRedirect({ back, reason: denied.reason, t })),
      }),
      providePanelServices(context)
    );
  }
);
