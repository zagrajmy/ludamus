import { Data, Effect, Option, Predicate, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";

import { AboutFlags } from "../../client/about/flags.js";
import { ContentPageFlags } from "../../client/content-page/flags.js";
import { AboutContent } from "../../client/effect-ui/pages/about.js";
import {
  ContentPageContent,
  rawHtmlSlot,
} from "../../client/effect-ui/pages/content-page.js";
import { CalendarMenu } from "../../client/effect-ui/pages/event-page/calendar-menu.js";
import { HERO_DESCRIPTION } from "../../client/effect-ui/pages/event-page/hero.js";
import {
  EventPageContent,
  scheduleIslandProps,
} from "../../client/effect-ui/pages/event-page/page.js";
import { spliceRawHtml } from "../../client/effect-ui/pages/event-page/raw-html.js";
import { ScheduleIsland } from "../../client/effect-ui/pages/event-page/schedule-island.js";
import {
  ROOM_LANES_STYLE,
  roomGridStyle,
} from "../../client/effect-ui/pages/event-page/schedule.js";
import { EventsFeed } from "../../client/effect-ui/pages/events-feed.js";
import { Landing } from "../../client/effect-ui/pages/landing/behaviour.js";
import { LandingContent } from "../../client/effect-ui/pages/landing/landing.js";
import {
  NotFoundContent,
  NotPortedContent,
} from "../../client/effect-ui/pages/not-found.js";
import {
  FacilitatorFiltersForm,
  FacilitatorTools,
  PanelFacilitatorsPage,
  facilitatorsTitle,
} from "../../client/effect-ui/pages/panel-facilitators.js";
import {
  ProposeContent,
  ProposeWizard,
} from "../../client/effect-ui/pages/propose.js";
import { ConsentBanner } from "../../client/effect-ui/shell/consent-banner.js";
import { Flashes } from "../../client/effect-ui/shell/flashes.js";
import { Frame } from "../../client/effect-ui/shell/frame.js";
import {
  IslandSlot,
  islandSlotMarkup,
  islandStateId,
  shellIslandsOf,
} from "../../client/effect-ui/shell/islands.js";
import type { IslandName } from "../../client/effect-ui/shell/islands.js";
import { PanelOpener } from "../../client/effect-ui/shell/panel-opener.js";
import { PanelSidebar } from "../../client/effect-ui/shell/panel-sidebar.js";
import { ThemeSwitcher } from "../../client/effect-ui/shell/theme-switcher.js";
import { ViewerMenus } from "../../client/effect-ui/shell/viewer-menus.js";
import { EventPageFlags } from "../../client/event-page/flags.js";
import { EventsFeedFlags } from "../../client/events-feed/flags.js";
import { LandingFlags } from "../../client/landing/flags.js";
import { PageFlags } from "../../client/model.js";
import type { Flags } from "../../client/model.js";
import { NotFoundFlags, NotPortedFlags } from "../../client/not-found/flags.js";
import { PanelChromeFlags } from "../../client/panel/chrome.js";
import { FacilitatorsFlags } from "../../client/panel/facilitators/flags.js";
import { PanelPageFlags } from "../../client/panel/flags.js";
import { ProposeFlags } from "../../client/propose/flags.js";
import { ShellFlags } from "../../client/shell/flags.js";
import { initShell } from "../../client/shell/model.js";
import { aboutTitle } from "../../features/about/view.js";
import { contentPageTitle } from "../../features/content-page/view.js";
import { eventsFeedTitle } from "../../features/events-feed/view.js";
import { landingTitle } from "../../features/landing/view.js";
import {
  notFoundTitle,
  notPortedTitle,
} from "../../features/not-found/view.js";
import { proposeTitle } from "../../features/propose/view.js";
import { documentTitle } from "../../features/shell/title.js";
import { translator } from "../../ui/i18n.js";
import { escapeAttribute, escapeText, shellHead } from "../document.js";
import { IslandSlotMissing } from "./island-slot-missing.js";
import { RawHtmlSlotMissing } from "./raw-html-slot-missing.js";
import { fillRichHtml, proposeRichHtml } from "./rich-html.js";

export const EffectUiPage = UiSchema.TaggedEnum({
  About: { flags: AboutFlags },
  ContentPage: { flags: ContentPageFlags },
  EventPage: { flags: EventPageFlags },
  EventsFeed: { flags: EventsFeedFlags },
  PanelFacilitators: { chrome: PanelChromeFlags, flags: FacilitatorsFlags },
  Landing: { flags: LandingFlags },
  NotFound: { flags: NotFoundFlags },
  NotPorted: { flags: NotPortedFlags },
  Propose: { flags: ProposeFlags },
});

export type RenderedPage = typeof EffectUiPage.Type;

export type EffectUiEntry =
  | "about"
  | "event-page"
  | "events-feed"
  | "landing"
  | "panel-facilitators"
  | "propose"
  | "static";

export type EntryAssets = Readonly<{
  entryScript: string;
  modulePreloads: readonly string[];
  stylesheets: readonly string[];
}>;

export type EffectUiAssets = Readonly<Record<EffectUiEntry, EntryAssets>>;

export class IslandRenderFailed extends Data.TaggedError("IslandRenderFailed")<{
  readonly failures: readonly unknown[];
  readonly island: IslandName;
}> {}

export const PageDocument = Html.component({
  message: Schema.Never,
  model: Schema.Struct({}),
  name: "PageDocument",
  props: Schema.Struct({ page: EffectUiPage, shell: ShellFlags }),
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const { page, shell } = h.props;
    const t = translator(shell.locale);

    if (Predicate.isTagged(page, "PanelFacilitators")) {
      return PanelFacilitatorsPage(h, {
        chrome: page.chrome,
        flags: page.flags,
        shell,
        t,
      });
    }

    return Frame(h, {
      layout: Predicate.isTagged(page, "Landing") ? "bleed" : "contained",
      content: [
        EffectUiPage.match(page, {
          About: ({ flags }) => AboutContent(h, flags, t),
          ContentPage: () => ContentPageContent(h, t),
          EventPage: ({ flags }) => EventPageContent(h, { flags, t }),
          EventsFeed: () => IslandSlot(h, "page"),
          PanelFacilitators: () => h.text(""),
          Landing: ({ flags }) => LandingContent(h, flags, t),
          NotFound: () => NotFoundContent(h, t),
          NotPorted: ({ flags }) => NotPortedContent(h, flags, t),
          Propose: ({ flags }) =>
            ProposeContent(h, { eventName: flags.eventName, t }),
        }),
      ],
      shell,
      t,
    });
  },
});

type RenderedIsland = Readonly<{
  html: string;
  name: IslandName;
  state: string;
}>;

const island = <Model>(
  name: IslandName,
  render: Effect.Effect<HtmlServer.Rendered<Model>>,
  transform: (html: string) => string = (html) => html
) =>
  render.pipe(
    Effect.flatMap((rendered) =>
      rendered.failures.length > 0
        ? Effect.fail(
            new IslandRenderFailed({
              failures: rendered.failures,
              island: name,
            })
          )
        : Effect.succeed<RenderedIsland>({
            html: transform(rendered.html),
            name,
            state: HtmlServer.serializeState(rendered.state),
          })
    )
  );

const islandOptions = { budget: 0, includeProps: true } as const;

const panelFacilitatorsIslands = (
  page: Extract<RenderedPage, { _tag: "PanelFacilitators" }>,
  shell: ShellFlags
) => {
  const { chrome, flags } = page;
  const { locale } = shell;

  const hasFilters =
    flags.rows.length > 0 ||
    flags.filters.search !== "" ||
    flags.filters.accreditation !== "" ||
    flags.filters.organizer !== "";

  return [
    island(
      "panel-sidebar",
      HtmlServer.renderToHtml(PanelSidebar, { chrome }, islandOptions)
    ),
    island(
      "panel-opener",
      HtmlServer.renderToHtml(PanelOpener, { locale }, islandOptions)
    ),
    island(
      "panel-tools",
      HtmlServer.renderToHtml(
        FacilitatorTools,
        { eventSlug: flags.eventSlug, listPath: flags.listPath, locale },
        islandOptions
      )
    ),
    ...(hasFilters
      ? [
          island(
            "panel-filters",
            HtmlServer.renderToHtml(
              FacilitatorFiltersForm,
              {
                filters: flags.filters,
                listPath: flags.listPath,
                locale,
              },
              islandOptions
            )
          ),
        ]
      : []),
  ];
};

const renderIslands = (page: RenderedPage, shell: ShellFlags) => {
  const shown = shellIslandsOf(shell);
  const { locale } = shell;

  return Effect.all(
    [
      Option.match(shell.viewer, {
        onNone: () => [],
        onSome: (viewer) => [
          island(
            "viewer-menus",
            HtmlServer.renderToHtml(
              ViewerMenus,
              {
                links: shell.links,
                locale,
                notifications: shell.notifications,
                viewer,
              },
              islandOptions
            )
          ),
        ],
      }),
      shown.flashes
        ? [
            island(
              "flashes",
              HtmlServer.renderToHtml(
                Flashes,
                { flashes: shell.flashes, locale },
                islandOptions
              )
            ),
          ]
        : [],
      [
        island(
          "theme",
          HtmlServer.renderToHtml(ThemeSwitcher, { locale }, islandOptions)
        ),
      ],
      shown.consent
        ? [
            island(
              "consent",
              HtmlServer.renderToHtml(ConsentBanner, { locale }, islandOptions)
            ),
          ]
        : [],
      Predicate.isTagged(page, "PanelFacilitators")
        ? panelFacilitatorsIslands(page, shell)
        : [],
      Predicate.isTagged(page, "Landing")
        ? [island("page", HtmlServer.renderToHtml(Landing, {}, islandOptions))]
        : [],
      Predicate.isTagged(page, "EventsFeed")
        ? [
            island(
              "page",
              HtmlServer.renderToHtml(
                EventsFeed,
                { feed: page.flags, locale },
                islandOptions
              )
            ),
          ]
        : [],
      Predicate.isTagged(page, "EventPage")
        ? [
            island(
              "event-calendar",
              HtmlServer.renderToHtml(
                CalendarMenu,
                {
                  dates: page.flags.hero.dates,
                  googleCalendarUrl: page.flags.hero.googleCalendarUrl,
                  icsUrl: page.flags.hero.icsUrl,
                  locale,
                },
                islandOptions
              )
            ),
            ...(page.flags.sessions.length > 0
              ? [
                  island(
                    "event-schedule",
                    HtmlServer.renderToHtml(
                      ScheduleIsland,
                      scheduleIslandProps(page.flags),
                      islandOptions
                    )
                  ),
                ]
              : []),
          ]
        : [],
      Predicate.isTagged(page, "Propose")
        ? [
            island(
              "wizard",
              HtmlServer.renderToHtml(ProposeWizard, page.flags, islandOptions)
            ).pipe(
              Effect.map((rendered) => ({
                ...rendered,
                html: fillRichHtml(rendered.html, proposeRichHtml(page.flags)),
              }))
            ),
          ]
        : [],
    ].flat()
  );
};

const spliceIsland = (html: string, rendered: RenderedIsland) => {
  const slot = islandSlotMarkup(rendered.name);

  return html.includes(slot)
    ? Effect.succeed(
        html.replace(
          slot,
          () => `${slot.slice(0, -"</div>".length)}${rendered.html}</div>`
        )
      )
    : Effect.fail(new IslandSlotMissing({ island: rendered.name }));
};

const spliceContentDocument = (html: string, page: RenderedPage) => {
  if (!Predicate.isTagged(page, "ContentPage")) {
    return Effect.succeed(html);
  }

  return html.includes(rawHtmlSlot)
    ? Effect.succeed(html.replace(rawHtmlSlot, () => page.flags.documentHtml))
    : Effect.fail(new RawHtmlSlotMissing({ slot: rawHtmlSlot }));
};

const titleOf = (page: RenderedPage, shell: ShellFlags) => {
  const context = {
    shell: initShell(shell),
    translator: translator(shell.locale),
  };

  return documentTitle({
    isRootSphere: shell.isRootSphere,
    page: EffectUiPage.match(page, {
      About: () => aboutTitle(context),
      ContentPage: ({ flags }) => contentPageTitle(flags, context),
      EventPage: ({ flags }) => ({ name: flags.hero.name, sphereSuffix: true }),
      EventsFeed: () => eventsFeedTitle(context),
      PanelFacilitators: ({ chrome }) =>
        facilitatorsTitle(chrome, translator(shell.locale)),
      Landing: () => landingTitle(context),
      NotFound: () => notFoundTitle(context),
      NotPorted: ({ flags }) => notPortedTitle(flags),
      Propose: () => proposeTitle(context),
    }),
    sphereName: shell.sphere.name,
  });
};

const rawFragmentsOf = (page: RenderedPage): ReadonlyMap<string, string> =>
  Predicate.isTagged(page, "EventPage")
    ? new Map([
        [HERO_DESCRIPTION, page.flags.hero.descriptionHtml],
        ...(Predicate.isTagged(page.flags.layout, "Compact") &&
        page.flags.view === "rooms"
          ? [
              [
                ROOM_LANES_STYLE,
                `<style>${roomGridStyle(page.flags.layout.rooms)}</style>`,
              ] as const,
            ]
          : []),
      ])
    : new Map();

const foldkitFlags = (page: RenderedPage, shell: ShellFlags): Flags => ({
  page: EffectUiPage.match(page, {
    About: ({ flags }) => PageFlags.About({ flags }),
    ContentPage: ({ flags }) => PageFlags.ContentPage({ flags }),
    EventPage: ({ flags }) => PageFlags.EventPage({ flags }),
    EventsFeed: ({ flags }) => PageFlags.EventsFeed({ flags }),
    PanelFacilitators: ({ chrome, flags }) =>
      PageFlags.Panel({
        flags: { chrome, page: PanelPageFlags.Facilitators({ flags }) },
      }),
    Landing: ({ flags }) => PageFlags.Landing({ flags }),
    NotFound: ({ flags }) => PageFlags.NotFound({ flags }),
    NotPorted: ({ flags }) => PageFlags.NotPorted({ flags }),
    Propose: ({ flags }) => PageFlags.Propose({ flags }),
  }),
  shell,
});

const startAfterStyles =
  '(()=>{const d=document.currentScript.dataset;for(const h of JSON.parse(d.preloads)){const l=document.createElement("link");l.rel="modulepreload";l.crossOrigin="";l.href=h;document.head.append(l)}import(d.entry)})()';

const documentOf = (
  options: Readonly<{
    assets: EntryAssets;
    body: string;
    head: string;
    lang: string;
    title: string;
  }>
) =>
  [
    "<!doctype html>",
    `<html lang="${escapeAttribute(options.lang)}">`,
    `<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${escapeText(options.title)}</title>`,
    options.head,
    ...options.assets.stylesheets.map(
      (href) =>
        `<link rel="stylesheet" crossorigin href="${escapeAttribute(href)}">`
    ),
    `</head><body><div id="root">${options.body}</div>`,
    `<script data-entry="${escapeAttribute(options.assets.entryScript)}" data-preloads="${escapeAttribute(JSON.stringify(options.assets.modulePreloads))}">${startAfterStyles}</script>`,
    "</body></html>",
  ].join("\n");

export const entryOf = (page: RenderedPage): EffectUiEntry =>
  EffectUiPage.match(page, {
    About: (): EffectUiEntry => "about",
    ContentPage: (): EffectUiEntry => "static",
    EventPage: (): EffectUiEntry => "event-page",
    EventsFeed: (): EffectUiEntry => "events-feed",
    PanelFacilitators: (): EffectUiEntry => "panel-facilitators",
    Landing: (): EffectUiEntry => "landing",
    NotFound: (): EffectUiEntry => "static",
    NotPorted: (): EffectUiEntry => "static",
    Propose: (): EffectUiEntry => "propose",
  });

export const renderEffectUiDocument = Effect.fn("EffectUi.renderDocument")(
  function* renderEffectUiDocument(
    options: Readonly<{
      assets: EffectUiAssets;
      page: RenderedPage;
      shell: ShellFlags;
    }>
  ) {
    const { page, shell } = options;

    const frame = yield* HtmlServer.renderToHtml(
      PageDocument,
      { page, shell },
      { budget: 0 }
    );

    const islands = yield* renderIslands(page, shell);

    const markup = yield* Effect.reduce(
      islands,
      () => spliceRawHtml(frame.html, rawFragmentsOf(page)),
      spliceIsland
    ).pipe(Effect.flatMap((html) => spliceContentDocument(html, page)));

    const states = islands.map(
      (rendered) =>
        `<script type="application/json" id="${islandStateId(rendered.name)}">${rendered.state}</script>`
    );

    const title = titleOf(page, shell);

    return documentOf({
      assets: options.assets[entryOf(page)],
      body: [markup, ...states].join(""),
      head: shellHead({ flags: foldkitFlags(page, shell), title }),
      lang: shell.locale,
      title,
    });
  }
);
