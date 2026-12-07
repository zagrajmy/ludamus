import { Cause, Effect, Option, Schema, pipe } from "effect";
import type { ManagedRuntime } from "effect";
import type { View } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";
import effectUiAssets from "virtual:zagrajmy/effect-ui-assets";

import { NotFoundContent } from "../client/effect-ui/pages/not-found.js";
import { Frame } from "../client/effect-ui/shell/frame.js";
import type { FrameLayout } from "../client/effect-ui/shell/frame.js";
import { PanelFrame } from "../client/effect-ui/shell/panel-frame.js";
import type { PanelHeaderView } from "../client/effect-ui/shell/panel-frame.js";
import type { PanelChromeFlags } from "../client/panel/chrome.js";
import type { ShellFlags } from "../client/shell/flags.js";
import { defaultDescription, documentTitle } from "../client/shell/title.js";
import type { PageTitle } from "../client/shell/title.js";
import { headTags } from "../server/effect-ui/head.js";
import {
  chromeIslands,
  documentOf,
  insertAll,
  islandOffset,
} from "../server/effect-ui/render.js";
import type { Insertion } from "../server/effect-ui/render.js";
import {
  clearedFlashCookie,
  flashCookieHeader,
  hasFlashCookie,
} from "../server/flash.js";
import type { FlashNote } from "../server/flash.js";
import { postedFormData } from "../server/form-body.js";
import type { RequestContext } from "../server/request-context.js";
import type { serverRuntime } from "../server/runtime.js";
import { loadShellFlags } from "../server/shell.js";
import { translator } from "../ui/i18n.js";
import type { Translator } from "../ui/i18n.js";

export type H = Html.H<never>;

export type Mount = <
  Name extends string,
  Props,
  Model,
  Msg,
  Events,
  V extends View.Elements,
>(
  island: Readonly<{
    component: Parameters<
      typeof HtmlServer.renderToHtml<Name, Props, Model, Msg, Events, never, V>
    >[0];
    from: string;
    key: string;
    name: Name;
    props: Parameters<
      typeof HtmlServer.renderToHtml<Name, Props, Model, Msg, Events, never, V>
    >[1];
  }>
) => View.Content<never>;

export type Kit = Readonly<{ mount: Mount; shell: ShellFlags; t: Translator }>;

export type Doc =
  | Readonly<{
      _tag: "Site";
      head: Head;
      layout: FrameLayout;
      view: (h: H, kit: Kit) => View.Content<never>;
    }>
  | Readonly<{
      _tag: "Panel";
      chrome: PanelChromeFlags;
      head: Head;
      view: (
        h: H,
        kit: Kit
      ) => Readonly<{
        content: View.Children<never, never>;
        header: PanelHeaderView<never>;
      }>;
    }>;

export type Head = Readonly<{ description?: string; title: PageTitle }>;

export type Reply =
  | Readonly<{ _tag: "Show"; doc: Doc; status: number }>
  | Readonly<{
      _tag: "Redirect";
      location: string;
      notes: readonly FlashNote[];
      status: 301 | 302;
    }>
  | Readonly<{ _tag: "NotFound" }>
  | Readonly<{ _tag: "Pass" }>
  | Readonly<{ _tag: "Json"; body: Schema.Json; status: number }>;

export const show = (doc: Doc, status = 200): Reply => ({
  _tag: "Show",
  doc,
  status,
});

export const redirect = (
  location: string,
  notes: readonly FlashNote[] = [],
  status: 301 | 302 = 302
): Reply => ({ _tag: "Redirect", location, notes, status });

export const notFound: Reply = { _tag: "NotFound" };

export const pass: Reply = { _tag: "Pass" };

export const json = (body: Schema.Json, status = 200): Reply => ({
  _tag: "Json",
  body,
  status,
});

export type Services = ManagedRuntime.ManagedRuntime.Services<
  typeof serverRuntime
>;

export type Params<Path extends string> =
  Path extends `${string}:${infer Name}/${infer Rest}`
    ? Readonly<Record<Name, string>> & Params<Rest>
    : unknown;

export type Route = Readonly<{
  method: "GET" | "POST";
  path: string;
  handle: (
    context: RequestContext,
    params: ReadonlyMap<string, string>
  ) => Effect.Effect<Option.Option<Response>, never, Services>;
}>;

const hasParams = <Path extends string>(
  path: Path,
  named: Readonly<Record<string, string>>
): named is Readonly<Record<string, string>> & Params<Path> =>
  path
    .split("/")
    .filter((part) => part.startsWith(":"))
    .every((part) => Object.hasOwn(named, part.slice(1)));

const isFormPost = (request: Request) => {
  const type = request.headers.get("content-type") ?? "";

  return (
    type.startsWith("application/x-www-form-urlencoded") ||
    type.startsWith("multipart/form-data")
  );
};

export const route = <const Path extends string, E>(
  spec: Readonly<{
    method: "GET" | "POST";
    path: Path;
    respond: (
      context: RequestContext,
      params: Params<Path>,
      form: FormData
    ) => Effect.Effect<Reply, E, Services>;
  }>
): Route => ({
  method: spec.method,
  path: spec.path,
  handle: (context, params) =>
    (spec.method === "POST" && isFormPost(context.request)
      ? postedFormData(context.request)
      : Effect.succeed(new FormData())
    ).pipe(
      Effect.flatMap((form) => {
        const named = Object.fromEntries(params);

        return hasParams(spec.path, named)
          ? spec.respond(context, named, form)
          : Effect.succeed(notFound);
      }),
      Effect.flatMap((reply) =>
        reply._tag === "Pass"
          ? Effect.succeedNone
          : Effect.asSome(respond(context, reply))
      ),
      Effect.catchCause((cause) =>
        Effect.logError("App route failed", Cause.pretty(cause)).pipe(
          Effect.as(
            Option.some(
              new Response("Something went wrong on our side.", {
                status: 500,
              })
            )
          )
        )
      )
    ),
});

export const matchPath = (pattern: string, pathname: string) => {
  const want = pattern.split("/");
  const got = pathname.split("/");

  if (want.length !== got.length) {
    return Option.none<ReadonlyMap<string, string>>();
  }

  const params = new Map<string, string>();

  for (const [index, part] of want.entries()) {
    const actual = decodeURIComponent(got[index] ?? "");

    if (part.startsWith(":")) {
      params.set(part.slice(1), actual);
    } else if (part !== actual) {
      return Option.none<ReadonlyMap<string, string>>();
    }
  }

  return Option.some<ReadonlyMap<string, string>>(params);
};

type Island = Readonly<{ html: string; slot: string; state: string }>;

export const islandSlot = (from: string, name: string, key: string) =>
  `${from}/${name}/${key}`;

const keyedInsertion = (html: string, island: Island): Insertion[] => {
  const marker = `data-island="${island.slot}"></div>`;
  const at = html.indexOf(marker);

  return at === -1
    ? []
    : [{ at: at + marker.length - "</div>".length, html: island.html }];
};

const Nothing = Schema.Struct({});

const renderDocument = Effect.fn("App.renderDocument")(function* renderDocument(
  doc: Doc,
  shell: ShellFlags
) {
  const t = translator(shell.locale);
  const pending: Effect.Effect<Island>[] = [];

  const kitFor = (h: H): Kit => ({
    mount: ({ component, from, key, name, props }) => {
      const slot = islandSlot(from, name, key);

      pending.push(
        HtmlServer.renderToHtml(component, props, {
          budget: 0,
          includeProps: true,
          key,
        }).pipe(
          Effect.map((rendered) => ({
            html: rendered.html,
            slot,
            state: HtmlServer.serializeState(rendered.state),
          }))
        )
      );

      return h.div.class("contents").attr("data-island", slot);
    },
    shell,
    t,
  });

  const Document = Html.component({
    message: Schema.Never,
    model: Nothing,
    name: "Document",
    props: Nothing,
  }).make({
    init: () => ({}),
    update: ($) => $.model,
    view: (h) => {
      switch (doc._tag) {
        case "Site": {
          return Frame(h, {
            content: [doc.view(h, kitFor(h))],
            layout: doc.layout,
            shell,
            t,
          });
        }

        case "Panel": {
          return PanelFrame(h, {
            chrome: doc.chrome,
            shell,
            t,
            ...doc.view(h, kitFor(h)),
          });
        }

        default: {
          return doc satisfies never;
        }
      }
    },
  });

  const frame = yield* HtmlServer.renderToHtml(Document, {}, { budget: 0 });

  const named = yield* Effect.all(
    chromeIslands(
      shell,
      doc._tag === "Panel" ? Option.some(doc.chrome) : Option.none()
    )
  );

  const keyed = yield* Effect.all(pending);

  const insertions = [
    ...(yield* pipe(
      named,
      Effect.forEach((island) => islandOffset(frame.html, island))
    )),
    ...keyed.flatMap((island) => keyedInsertion(frame.html, island)),
  ];

  const title = documentTitle({
    isRootSphere: shell.isRootSphere,
    page: doc.head.title,
    sphereName: shell.sphere.name,
  });

  return documentOf({
    assets: effectUiAssets.app,
    body: [
      ...insertAll(frame.html, insertions),
      ...named.map(
        (island) =>
          `<script type="application/json" id="island-state-${island.name}">${island.state}</script>`
      ),
      ...keyed.map(
        (island) =>
          `<script type="application/json" data-island-state="${island.slot}">${island.state}</script>`
      ),
    ],
    head: headTags({
      description:
        doc.head.description ??
        defaultDescription({
          isRootSphere: shell.isRootSphere,
          sphereName: shell.sphere.name,
          translator: t,
        }),
      image: "/static/og-image.jpg",
      noindex: false,
      previewTitle: title,
      shell,
    }),
    lang: shell.locale,
    title,
  });
});

const pageHeaders = { "cache-control": "private, no-store", vary: "cookie" };

const notFoundDoc = (t: Translator): Doc => ({
  _tag: "Site",
  head: {
    title: { name: `${t.t("Page Not Found")} • 404`, sphereSuffix: true },
  },
  layout: "contained",
  view: (h) => NotFoundContent(h, t),
});

const showDocument = Effect.fn("App.showDocument")(function* showDocument(
  context: RequestContext,
  doc: Doc,
  status: number
) {
  const html = yield* renderDocument(doc, yield* loadShellFlags(context));

  const headers = new Headers({
    ...pageHeaders,
    "content-type": "text/html; charset=utf-8",
  });

  if (hasFlashCookie(context.request)) {
    headers.set("set-cookie", clearedFlashCookie);
  }

  return new Response(html, {
    headers,
    status,
  });
});

const respond = Effect.fn("App.respond")(function* respond(
  context: RequestContext,
  reply: Exclude<Reply, Readonly<{ _tag: "Pass" }>>
) {
  switch (reply._tag) {
    case "Redirect": {
      const headers = new Headers({ location: reply.location });

      if (reply.notes.length > 0) {
        headers.append("set-cookie", flashCookieHeader(reply.notes));
      }

      return new Response(null, { headers, status: reply.status });
    }

    case "Json": {
      return Response.json(reply.body, { status: reply.status });
    }

    case "NotFound": {
      return yield* showDocument(context, notFoundDoc(context.translator), 404);
    }

    case "Show": {
      return yield* showDocument(context, reply.doc, reply.status);
    }

    default: {
      return reply satisfies never;
    }
  }
});

export const findRoute = (routes: readonly Route[], request: Request) => {
  const method = request.method === "HEAD" ? "GET" : request.method;
  const { pathname } = new URL(request.url);

  for (const candidate of routes) {
    const params = matchPath(candidate.path, pathname);

    if (candidate.method === method && Option.isSome(params)) {
      return Option.some((context: RequestContext) =>
        candidate.handle(context, params.value)
      );
    }
  }

  return Option.none();
};
