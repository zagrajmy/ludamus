import { Data, Effect, Option, Predicate, Schema } from "effect";
import { Html, HtmlServer } from "effect/ui/html";

import {
  rawHtmlOffset,
  spliceRawHtml,
} from "../../client/effect-ui/kit/raw-html.js";
import { AboutContent } from "../../client/effect-ui/pages/about.js";
import {
  ACCEPT_DESCRIPTION,
  AcceptContent,
  AcceptForm,
} from "../../client/effect-ui/pages/accept-page.js";
import {
  ContentPageContent,
  DOCUMENT_SLOT,
} from "../../client/effect-ui/pages/content-page.js";
import {
  ENROLL_DESCRIPTION,
  EnrollContent,
  EnrollForm,
} from "../../client/effect-ui/pages/enroll-page.js";
import { CalendarMenu } from "../../client/effect-ui/pages/event-page/calendar-menu.js";
import { HERO_DESCRIPTION } from "../../client/effect-ui/pages/event-page/hero.js";
import {
  EventPageContent,
  scheduleIslandProps,
} from "../../client/effect-ui/pages/event-page/page.js";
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
  OfferActions,
  OfferContent,
} from "../../client/effect-ui/pages/offer-page.js";
import { EventSettingsIsland } from "../../client/effect-ui/pages/panel-event-settings.js";
import { FacilitatorFormIsland } from "../../client/effect-ui/pages/panel-facilitator-pages.js";
import {
  FacilitatorFiltersForm,
  FacilitatorTools,
} from "../../client/effect-ui/pages/panel-facilitators.js";
import {
  ProposalMenu,
  menuPropsOf,
} from "../../client/effect-ui/pages/panel-proposal-detail.js";
import { ProposalFormIsland } from "../../client/effect-ui/pages/panel-proposal-form.js";
import { ProposalSettingsIsland } from "../../client/effect-ui/pages/panel-proposal-settings.js";
import {
  ProposalFiltersForm,
  ProposalTools,
  ProposalTrackScope,
} from "../../client/effect-ui/pages/panel-proposals.js";
import { SphereSettingsIsland } from "../../client/effect-ui/pages/panel-sphere-settings.js";
import { TimetableBoard } from "../../client/effect-ui/pages/panel-timetable.js";
import { TrackFormIsland } from "../../client/effect-ui/pages/panel-tracks.js";
import { SpaceTreeIsland } from "../../client/effect-ui/pages/panel-venues.js";
import { PanelPage } from "../../client/effect-ui/pages/panel.js";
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
import { PanelConfirm } from "../../client/effect-ui/shell/panel-confirm.js";
import { PanelOpener } from "../../client/effect-ui/shell/panel-opener.js";
import { PanelSidebar } from "../../client/effect-ui/shell/panel-sidebar.js";
import { ThemeSwitcher } from "../../client/effect-ui/shell/theme-switcher.js";
import { ViewerMenus } from "../../client/effect-ui/shell/viewer-menus.js";
import type { FacilitatorsFlags } from "../../client/panel/facilitators/flags.js";
import { PanelPageFlags } from "../../client/panel/flags.js";
import type { ProposalsFlags } from "../../client/panel/proposals/flags.js";
import { ShellFlags } from "../../client/shell/flags.js";
import { translator } from "../../ui/i18n.js";
import { escapeAttribute, escapeText, shellHead, titleOf } from "./head.js";
import { IslandSlotMissing } from "./island-slot-missing.js";
import { EffectUiPage } from "./page.js";
import type { RenderedPage } from "./page.js";
import { proposeRawFragments } from "./propose-fragments.js";

export type EffectUiEntry =
  | "about"
  | "event-page"
  | "events-feed"
  | "landing"
  | "panel"
  | "propose"
  | "static"
  | "task";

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

    if (Predicate.isTagged(page, "Panel")) {
      return PanelPage(h, {
        chrome: page.chrome,
        page: page.page,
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
          EnrollPage: ({ flags }) => EnrollContent(h, { flags, t }),
          EventPage: ({ flags }) => EventPageContent(h, { flags, t }),
          EventsFeed: () => IslandSlot(h, "page"),
          OfferPage: ({ flags }) => OfferContent(h, { flags, t }),
          Panel: () => h.text(""),
          Landing: ({ flags }) => LandingContent(h, flags, t),
          NotFound: () => NotFoundContent(h, t),
          NotPorted: ({ flags }) => NotPortedContent(h, flags, t),
          ProposalAccept: ({ flags }) => AcceptContent(h, { flags, t }),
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

const facilitatorsIslands = (
  flags: FacilitatorsFlags,
  locale: ShellFlags["locale"]
) => {
  const hasFilters =
    flags.rows.length > 0 ||
    flags.filters.search !== "" ||
    flags.filters.accreditation !== "" ||
    flags.filters.organizer !== "";

  return [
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

const proposalsIslands = (
  flags: ProposalsFlags,
  locale: ShellFlags["locale"]
) => [
  island(
    "proposal-filters",
    HtmlServer.renderToHtml(
      ProposalFiltersForm,
      {
        categories: flags.categories,
        fields: flags.fields,
        filterStatus: flags.filterStatus,
        filters: flags.filters,
        listPath: flags.listPath,
        locale,
      },
      islandOptions
    )
  ),
  island(
    "proposal-tools",
    HtmlServer.renderToHtml(
      ProposalTools,
      { eventSlug: flags.eventSlug, fullPath: flags.fullPath, locale },
      islandOptions
    )
  ),
  confirmIsland(locale),
  ...(flags.tracks.length > 0
    ? [
        island(
          "proposal-track",
          HtmlServer.renderToHtml(
            ProposalTrackScope,
            {
              fields: flags.fields.map(({ id, value }) => ({ id, value })),
              filters: flags.filters,
              listPath: flags.listPath,
              locale,
              tracks: flags.tracks,
            },
            islandOptions
          )
        ),
      ]
    : []),
];

const confirmIsland = (locale: ShellFlags["locale"]) =>
  island(
    "panel-confirm",
    HtmlServer.renderToHtml(PanelConfirm, { locale }, islandOptions)
  );

const panelPageIslands = (page: PanelPageFlags, locale: ShellFlags["locale"]) =>
  PanelPageFlags.match(page, {
    CategoryForm: () => [],
    Cfp: () => [confirmIsland(locale)],
    Dashboard: () => [],
    EventCreate: () => [],
    EventSettings: ({ flags }) => [
      island(
        "event-settings",
        HtmlServer.renderToHtml(
          EventSettingsIsland,
          { ...flags, locale },
          islandOptions
        )
      ),
    ],
    FacilitatorBin: () => [confirmIsland(locale)],
    FacilitatorDetail: () => [confirmIsland(locale)],
    FacilitatorForm: ({ flags }) => [
      island(
        "facilitator-form",
        HtmlServer.renderToHtml(
          FacilitatorFormIsland,
          { ...flags, locale },
          islandOptions
        )
      ),
    ],
    Facilitators: ({ flags }) => facilitatorsIslands(flags, locale),
    ProposalDetail: ({ flags }) => [
      confirmIsland(locale),
      ...(flags.scheduled === ""
        ? [
            island(
              "proposal-menu",
              HtmlServer.renderToHtml(
                ProposalMenu,
                menuPropsOf(flags, { locale, t: translator(locale) }),
                islandOptions
              )
            ),
          ]
        : []),
    ],
    ProposalSettings: ({ flags }) => [
      island(
        "proposal-settings",
        HtmlServer.renderToHtml(
          ProposalSettingsIsland,
          { ...flags, locale },
          islandOptions
        )
      ),
    ],
    ProposalForm: ({ flags }) => [
      island(
        "proposal-form",
        HtmlServer.renderToHtml(
          ProposalFormIsland,
          { ...flags, locale },
          islandOptions
        )
      ),
    ],
    Proposals: ({ flags }) => proposalsIslands(flags, locale),
    SpaceCopy: () => [],
    SpaceForm: () => [],
    SphereSettings: ({ flags }) => [
      island(
        "sphere-settings",
        HtmlServer.renderToHtml(
          SphereSettingsIsland,
          { ...flags, locale },
          islandOptions
        )
      ),
    ],
    Timetable: ({ flags }) => [
      island(
        "timetable",
        HtmlServer.renderToHtml(
          TimetableBoard,
          { ...flags, locale },
          islandOptions
        )
      ),
    ],
    TrackForm: ({ flags }) => [
      island(
        "panel-form",
        HtmlServer.renderToHtml(
          TrackFormIsland,
          { ...flags, locale },
          islandOptions
        )
      ),
    ],
    Tracks: () => [confirmIsland(locale)],
    Venues: ({ flags }) => [
      island(
        "space-tree",
        HtmlServer.renderToHtml(
          SpaceTreeIsland,
          { ...flags, locale },
          islandOptions
        )
      ),
      confirmIsland(locale),
    ],
  });

const panelIslands = (
  page: Extract<RenderedPage, { _tag: "Panel" }>,
  shell: ShellFlags
) => {
  const { chrome } = page;
  const { locale } = shell;

  return [
    island(
      "panel-sidebar",
      HtmlServer.renderToHtml(PanelSidebar, { chrome }, islandOptions)
    ),
    island(
      "panel-opener",
      HtmlServer.renderToHtml(PanelOpener, { locale }, islandOptions)
    ),
    ...panelPageIslands(page.page, locale),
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
      Predicate.isTagged(page, "Panel") ? panelIslands(page, shell) : [],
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
      Predicate.isTagged(page, "EnrollPage")
        ? [
            island(
              "enroll-form",
              HtmlServer.renderToHtml(
                EnrollForm,
                {
                  avatars: page.flags.avatars,
                  eventUrl: page.flags.eventUrl,
                  form: page.flags.form,
                  locale,
                  partiesUrl: page.flags.partiesUrl,
                  partyParam: page.flags.partyParam,
                },
                islandOptions
              )
            ),
          ]
        : [],
      Predicate.isTagged(page, "OfferPage")
        ? [
            island(
              "offer-actions",
              HtmlServer.renderToHtml(
                OfferActions,
                { locale, token: page.flags.token },
                islandOptions
              )
            ),
          ]
        : [],
      Predicate.isTagged(page, "ProposalAccept")
        ? [
            island(
              "accept-form",
              HtmlServer.renderToHtml(
                AcceptForm,
                {
                  blocker: page.flags.blocker,
                  busy: page.flags.busy,
                  durationMinutes: page.flags.durationMinutes,
                  eventSlug: page.flags.eventSlug,
                  locale,
                  offeredHint: page.flags.offeredHint,
                  sessionId: page.flags.sessionId,
                  spaceRequired: page.flags.spaceRequired,
                  spaces: page.flags.spaces,
                  startTime: page.flags.startTime,
                  title: page.flags.title,
                },
                islandOptions
              )
            ),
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
                html: spliceRawHtml(
                  rendered.html,
                  proposeRawFragments(page.flags)
                ),
              }))
            ),
          ]
        : [],
    ].flat()
  );
};

type Insertion = Readonly<{ at: number; html: string }>;

const islandOffset = (html: string, rendered: RenderedIsland) => {
  const slot = islandSlotMarkup(rendered.name);
  const at = html.indexOf(slot);

  return at === -1
    ? Effect.fail(new IslandSlotMissing({ island: rendered.name }))
    : Effect.succeed<Insertion>({
        at: at + slot.length - "</div>".length,
        html: rendered.html,
      });
};

const rawInsertions = (
  html: string,
  fragments: ReadonlyMap<string, string>
): Insertion[] =>
  [...fragments].flatMap(([slot, fragment]) => {
    const at = rawHtmlOffset(html, slot);

    return at === -1 ? [] : [{ at, html: fragment }];
  });

const insertAll = (html: string, insertions: readonly Insertion[]) => {
  const ordered = insertions.toSorted((left, right) => left.at - right.at);
  const pieces: string[] = [];
  let from = 0;

  for (const { at, html: inserted } of ordered) {
    pieces.push(html.slice(from, at), inserted);
    from = at;
  }

  pieces.push(html.slice(from));

  return pieces;
};

const rawFragmentsOf = (page: RenderedPage): ReadonlyMap<string, string> => {
  if (Predicate.isTagged(page, "ContentPage")) {
    return new Map([[DOCUMENT_SLOT, page.flags.documentHtml]]);
  }

  if (Predicate.isTagged(page, "EnrollPage")) {
    return new Map([[ENROLL_DESCRIPTION, page.flags.descriptionHtml]]);
  }

  if (Predicate.isTagged(page, "ProposalAccept")) {
    return new Map([[ACCEPT_DESCRIPTION, page.flags.descriptionHtml]]);
  }

  return Predicate.isTagged(page, "EventPage")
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
};

const preloadList = (preloads: readonly string[]) =>
  Schema.encodeOption(Schema.fromJsonString(Schema.Array(Schema.String)))(
    preloads
  ).pipe(Option.getOrElse(() => "[]"));

const startAfterStyles =
  '(()=>{const d=document.currentScript.dataset;for(const h of JSON.parse(d.preloads)){const l=document.createElement("link");l.rel="modulepreload";l.crossOrigin="";l.href=h;document.head.append(l)}import(d.entry)})()';

const documentOf = (
  options: Readonly<{
    assets: EntryAssets;
    body: readonly string[];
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
    `</head><body><div id="root">${options.body.join("")}</div>`,
    `<script data-entry="${escapeAttribute(options.assets.entryScript)}" data-preloads="${escapeAttribute(preloadList(options.assets.modulePreloads))}">${startAfterStyles}</script>`,
    "</body></html>",
  ].join("\n");

export const entryOf = (page: RenderedPage): EffectUiEntry =>
  EffectUiPage.match(page, {
    About: (): EffectUiEntry => "about",
    ContentPage: (): EffectUiEntry => "static",
    EnrollPage: (): EffectUiEntry => "task",
    EventPage: (): EffectUiEntry => "event-page",
    EventsFeed: (): EffectUiEntry => "events-feed",
    OfferPage: (): EffectUiEntry => "task",
    Panel: (): EffectUiEntry => "panel",
    Landing: (): EffectUiEntry => "landing",
    NotFound: (): EffectUiEntry => "static",
    NotPorted: (): EffectUiEntry => "static",
    ProposalAccept: (): EffectUiEntry => "task",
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

    const islandInsertions = yield* Effect.forEach(
      islands,
      (rendered) => islandOffset(frame.html, rendered),
      { concurrency: 1 }
    );

    const markup = insertAll(frame.html, [
      ...rawInsertions(frame.html, rawFragmentsOf(page)),
      ...islandInsertions,
    ]);

    const states = islands.map(
      (rendered) =>
        `<script type="application/json" id="${islandStateId(rendered.name)}">${rendered.state}</script>`
    );

    const title = titleOf(page, shell);

    return documentOf({
      assets: options.assets[entryOf(page)],
      body: [...markup, ...states],
      head: shellHead({ page, shell, title }),
      lang: shell.locale,
      title,
    });
  }
);
