import type { CurrentSphere, CurrentViewer, Event } from "@zagrajmy/core";
import { loadPanelEventChrome } from "@zagrajmy/core/panel/context";
import { PanelAccessDenied } from "@zagrajmy/core/panel/panel-access-denied";
import { Effect, Option, Schema } from "effect";
import type { View } from "effect/ui";

import type { PanelHeaderView } from "../client/effect-ui/shell/panel-frame.js";
import type { PanelChromeFlags, PanelNav } from "../client/panel/chrome.js";
import { bullet } from "../client/shell/title.js";
import {
  CsrfToken,
  eventChrome,
  providePanelServices,
} from "../server/pages/panel/context.js";
import type { RequestContext } from "../server/request-context.js";
import { redirect, route, show } from "./page.js";
import type { H, Kit, Params, Reply, Route, Services } from "./page.js";

export type PanelContext = Readonly<{
  chrome: PanelChromeFlags;
  context: RequestContext;
  csrfToken: string;
  event: Event;
}>;

export type PanelServices = Services | CurrentSphere | CurrentViewer;

const LOGIN_URL = "/crowd/login-required/";

export const refused = (context: RequestContext, denied: PanelAccessDenied) => {
  const { t } = context.translator;
  const here = `${context.url.pathname}${context.url.search}`;

  switch (denied.reason) {
    case "sign_in": {
      return redirect(
        `${LOGIN_URL}?next=${encodeURIComponent(here).replaceAll("%2F", "/")}`
      );
    }

    case "read_only": {
      return redirect(here, [
        {
          level: "error",
          text: t("Your role can read the panel, but not make changes here."),
        },
      ]);
    }

    case "no_panel_access": {
      return redirect("/", [
        {
          level: "error",
          text: t("You don't have permission to access the backoffice panel."),
        },
      ]);
    }

    default: {
      return denied.reason satisfies never;
    }
  }
};

export const panelRoute = <
  const Path extends `/panel/event/:slug/${string}`,
  E,
>(
  spec: Readonly<{
    method: "GET" | "POST";
    nav: PanelNav;
    path: Path;
    respond: (
      panel: PanelContext,
      params: Params<Path>,
      form: FormData
    ) => Effect.Effect<Reply, E, PanelServices>;
  }>
): Route =>
  route({
    method: spec.method,
    path: spec.path,
    respond: (
      context,
      params: Params<"/panel/event/:slug/"> & Params<Path>,
      form
    ) =>
      Effect.gen(function* panelRequest() {
        const loaded = yield* loadPanelEventChrome({
          mode: "read",
          slug: params.slug,
        }).pipe(
          Effect.asSome,
          Effect.catchTag("NotFound", () => Effect.succeedNone)
        );

        if (Option.isNone(loaded)) {
          return redirect("/panel/", [
            { level: "error", text: context.translator.t("Event not found.") },
          ]);
        }

        return yield* spec.respond(
          {
            chrome: eventChrome(context, {
              ...loaded.value,
              activeNav: spec.nav,
            }),
            context,
            csrfToken: yield* CsrfToken,
            event: loaded.value.event,
          },
          params,
          form
        );
      }).pipe(
        Effect.catchIf(Schema.is(PanelAccessDenied), (denied) =>
          Effect.succeed(refused(context, denied))
        ),
        providePanelServices(context)
      ),
  });

export const panelPage = (
  panel: PanelContext,
  title: string,
  view: (
    h: H,
    kit: Kit
  ) => Readonly<{
    content: View.Children<never, never>;
    header: PanelHeaderView<never>;
  }>
) =>
  show({
    _tag: "Panel",
    chrome: panel.chrome,
    head: {
      title: {
        name: `${title}${bullet}${panel.event.name}`,
        sphereSuffix: false,
      },
    },
    view,
  });
