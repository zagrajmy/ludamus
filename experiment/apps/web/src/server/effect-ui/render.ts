import { Data, Effect, Option, Predicate, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";

import { AboutFlags } from "../../client/about/flags.js";
import { AboutContent } from "../../client/effect-ui/pages/about.js";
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
import { ThemeSwitcher } from "../../client/effect-ui/shell/theme-switcher.js";
import { ViewerMenus } from "../../client/effect-ui/shell/viewer-menus.js";
import { EventPageFlags } from "../../client/event-page/flags.js";
import { EventsFeedFlags } from "../../client/events-feed/flags.js";
import { PageFlags } from "../../client/model.js";
import type { Flags } from "../../client/model.js";
import { ShellFlags } from "../../client/shell/flags.js";
import { initShell } from "../../client/shell/model.js";
import { aboutTitle } from "../../features/about/view.js";
import { eventsFeedTitle } from "../../features/events-feed/view.js";
import { documentTitle } from "../../features/shell/title.js";
import { translator } from "../../ui/i18n.js";
import { escapeAttribute, escapeText, shellHead } from "../document.js";
import { IslandSlotMissing } from "./island-slot-missing.js";

export const EffectUiPage = UiSchema.TaggedEnum({
  About: { flags: AboutFlags },
  EventPage: { flags: EventPageFlags },
  EventsFeed: { flags: EventsFeedFlags },
});

export type RenderedPage = typeof EffectUiPage.Type;

export type EffectUiEntry = "about" | "event-page" | "events-feed";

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

    return Frame(h, {
      content: [
        EffectUiPage.match(page, {
          About: ({ flags }) => AboutContent(h, flags, t),
          EventPage: ({ flags }) => EventPageContent(h, { flags, t }),
          EventsFeed: () => IslandSlot(h, "page"),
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
  render: Effect.Effect<HtmlServer.Rendered<Model>>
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
            html: rendered.html,
            name,
            state: HtmlServer.serializeState(rendered.state),
          })
    )
  );

const islandOptions = { budget: 0, includeProps: true } as const;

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

const titleOf = (page: RenderedPage, shell: ShellFlags) => {
  const context = {
    shell: initShell(shell),
    translator: translator(shell.locale),
  };

  return documentTitle({
    isRootSphere: shell.isRootSphere,
    page: EffectUiPage.match(page, {
      About: () => aboutTitle(context),
      EventPage: ({ flags }) => ({ name: flags.hero.name, sphereSuffix: true }),
      EventsFeed: () => eventsFeedTitle(context),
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
    EventPage: ({ flags }) => PageFlags.EventPage({ flags }),
    EventsFeed: ({ flags }) => PageFlags.EventsFeed({ flags }),
  }),
  shell,
});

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
    ...options.assets.modulePreloads.map(
      (href) =>
        `<link rel="modulepreload" crossorigin href="${escapeAttribute(href)}">`
    ),
    ...options.assets.stylesheets.map(
      (href) =>
        `<link rel="stylesheet" crossorigin href="${escapeAttribute(href)}">`
    ),
    `</head><body><div id="root">${options.body}</div>`,
    `<script type="module" crossorigin src="${escapeAttribute(options.assets.entryScript)}"></script>`,
    "</body></html>",
  ].join("\n");

export const entryOf = (page: RenderedPage): EffectUiEntry =>
  EffectUiPage.match(page, {
    About: (): EffectUiEntry => "about",
    EventPage: (): EffectUiEntry => "event-page",
    EventsFeed: (): EffectUiEntry => "events-feed",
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
    );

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
