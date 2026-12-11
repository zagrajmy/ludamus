import { Effect, Option, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";

import { cx } from "../../../ui/cx.js";
import { translator } from "../../../ui/i18n.js";
import type { Translator } from "../../../ui/i18n.js";
import type { IconData } from "../../../ui/icon.js";
import {
  arrowDownTrayOutline,
  arrowUpTrayOutline,
  buildingOffice2Outline,
  calendarDaysOutline,
  chevronDownOutline,
  cog6ToothOutline,
  documentTextOutline,
  homeOutline,
  identificationOutline,
  keyOutline,
  mapOutline,
  megaphoneOutline,
  noSymbolOutline,
  plusOutline,
  printerOutline,
  receiptPercentOutline,
  rectangleStackOutline,
  tagOutline,
  ticketOutline,
  userGroupOutline,
} from "../../../ui/icons.js";
import {
  PanelCategory,
  PanelChromeFlags,
  eventIndexPath,
  eventPath,
  panelCategories,
} from "../../panel/chrome.js";
import type { PanelNav } from "../../panel/chrome.js";
import { readStorage, writeStorage } from "../../shell/browser.js";
import { Icon } from "../kit/icon.js";
import { SidebarGlyph } from "../kit/sidebar-glyph.js";

export const SIDEBAR_EVENT = "zagrajmy:panel-sidebar";

export const FOLD_KEY = "panel-sidebar-folded";

export const categoryKey = (category: PanelCategory) => `panel-cat-${category}`;

export const PanelSidebarMessage = UiSchema.TaggedEnum({
  ChangedEvent: { slug: Schema.String },
  ClickedCategory: { category: PanelCategory },
  ClickedFold: {},
  ClosedSidebar: {},
  LoadedStoredCategories: { collapsed: Schema.Array(PanelCategory) },
  OpenedSidebar: {},
  PressedEscape: {},
  StoredChrome: {},
});

export const ReadStoredCategories = Command.make(
  "ReadStoredCategories",
  {},
  () =>
    Effect.all(
      panelCategories.map((category) =>
        readStorage(categoryKey(category)).pipe(
          Effect.map((stored) =>
            Option.contains(stored, "1") ? [category] : []
          )
        )
      )
    ).pipe(
      Effect.map((found) =>
        PanelSidebarMessage.LoadedStoredCategories({ collapsed: found.flat() })
      )
    )
);

export const StoreCategory = Command.make(
  "StoreCategory",
  { args: { category: PanelCategory, collapsed: Schema.Boolean } },
  ({ category, collapsed }) =>
    Effect.sync(() => {
      document.documentElement.classList.toggle(`catc-${category}`, collapsed);
    }).pipe(
      Effect.andThen(
        writeStorage(categoryKey(category), Option.some(collapsed ? "1" : "0"))
      ),
      Effect.as(PanelSidebarMessage.StoredChrome())
    )
);

export const ToggleFold = Command.make("ToggleFold", {}, () =>
  Effect.sync(() =>
    document.documentElement.toggleAttribute("data-folded")
  ).pipe(
    Effect.flatMap((folded) =>
      writeStorage(FOLD_KEY, Option.some(folded ? "1" : "0"))
    ),
    Effect.as(PanelSidebarMessage.StoredChrome())
  )
);

export const LoadPanelPage = Command.make(
  "LoadPanelPage",
  { args: { href: Schema.String } },
  ({ href }) =>
    Effect.sync(() => {
      window.location.assign(href);
    }).pipe(Effect.as(PanelSidebarMessage.StoredChrome()))
);

export const PanelSidebarProps = Schema.Struct({ chrome: PanelChromeFlags });

type Message = typeof PanelSidebarMessage.Type;

type H = Html.H<Message>;

type LinkSpec = Readonly<{
  href: string;
  icon: IconData;
  key?: PanelNav;
  label: string;
  newTab?: boolean;
}>;

const SidebarLink = (h: H, link: LinkSpec, active: PanelNav) =>
  h.a
    .key(link.href)
    .attrs({
      "aria-current":
        link.key !== undefined && link.key === active ? "page" : undefined,
      href: link.href,
      rel: link.newTab === true ? "noopener" : undefined,
      target: link.newTab === true ? "_blank" : undefined,
      title: link.label,
    })
    .class(
      "flex text-sm items-center px-2 py-3 lg:folded:justify-center text-foreground-secondary hover:bg-bg-secondary hover:text-foreground dark:hover:bg-bg-tertiary aria-[current=page]:text-foreground aria-[current=page]:bg-bg-secondary dark:aria-[current=page]:bg-bg-tertiary rounded-lg transition hover:duration-0"
    )
    .children(
      Icon(h, link.icon, "size-4.5 mr-2 lg:folded:mr-0"),
      h.span.class("lg:folded:hidden").children(link.label)
    );

const Category = (
  h: H,
  options: Readonly<{
    collapsed: readonly PanelCategory[];
    extraClass?: string;
    foldable: boolean;
    key: PanelCategory;
    label: string;
    links: readonly LinkSpec[];
    active: PanelNav;
  }>
) => {
  const isCollapsed =
    options.foldable && options.collapsed.includes(options.key);

  return h.div
    .key(options.key)
    .class(options.extraClass)
    .attr("data-cat", options.foldable ? options.key : undefined)
    .children(
      options.foldable
        ? h.button
            .attrs({
              "aria-controls": `sidebar-cat-${options.key}`,
              "aria-expanded": isCollapsed ? "false" : "true",
              "data-action": "toggle-category",
              type: "button",
            })
            .class(
              "lg:folded:hidden flex w-full items-center justify-between px-2 pt-2 pb-1 text-xs font-semibold uppercase tracking-wider text-foreground-muted hover:text-foreground active:scale-100!"
            )
            .on(
              "click",
              PanelSidebarMessage.ClickedCategory({ category: options.key })
            )
            .children(
              h.span.children(options.label),
              h.span
                .class(
                  cx(
                    "sidebar-cat-chevron transition-transform duration-150",
                    isCollapsed && "-rotate-90"
                  )
                )
                .children(Icon(h, chevronDownOutline, "w-4 h-4"))
            )
        : h.p
            .class(
              "lg:folded:hidden px-2 pt-2 pb-1 text-xs font-semibold uppercase tracking-wider text-foreground-muted"
            )
            .children(options.label),
      h.div
        .id(`sidebar-cat-${options.key}`)
        .class(
          cx("sidebar-cat-body flex flex-col gap-0.5", isCollapsed && "hidden!")
        )
        .children(
          options.links.map((link) => SidebarLink(h, link, options.active))
        )
    );
};

const NewEventLink = (
  h: H,
  options: Readonly<{ active: PanelNav; iconOnly: boolean; label: string }>
) =>
  h.a
    .attrs({
      "aria-current": options.active === "event-create" ? "page" : undefined,
      "aria-label": options.iconOnly ? options.label : undefined,
      href: "/panel/events/new/",
      title: options.label,
    })
    .class(
      cx(
        "inline-flex items-center p-2 shrink-0 rounded-lg transition text-foreground-muted hover:text-foreground hover:bg-bg-secondary dark:hover:bg-bg-tertiary aria-[current=page]:text-foreground aria-[current=page]:bg-bg-secondary dark:aria-[current=page]:bg-bg-tertiary",
        options.iconOnly
          ? "justify-center"
          : "flex-1 gap-2 text-sm lg:folded:flex-none"
      )
    )
    .children(
      Icon(h, plusOutline, "size-5"),
      !options.iconOnly &&
        h.span.class("lg:folded:hidden").children(options.label)
    );

const EventSelector = (
  h: H,
  options: Readonly<{ chrome: PanelChromeFlags; t: Translator }>
) => {
  const { chrome } = options;

  if (chrome.events.length === 0) {
    return false;
  }

  return h.div.class("relative min-w-0 flex-1 lg:folded:hidden").children(
    h.label
      .attr("for", "eventSelector")
      .class("sr-only")
      .children(options.t.t("Event")),
    h.select
      .id("eventSelector")
      .attr("data-action", "switch-event")
      .class(
        "w-full appearance-none text-ellipsis bg-bg-secondary border border-border text-foreground rounded-lg pl-3 pr-8 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary dark:bg-bg-tertiary"
      )
      .on("change", ({ value }) =>
        PanelSidebarMessage.ChangedEvent({ slug: value })
      )
      .children(
        Option.isNone(chrome.currentEvent) &&
          h.option
            .attr("value", "")
            .disabled(true)
            .selected(true)
            .children(options.t.t("Choose an event")),
        chrome.events.map((event) =>
          h.option
            .key(event.slug)
            .attrs({
              "data-url": eventIndexPath(event.slug),
              value: event.slug,
            })
            .selected(
              Option.exists(
                chrome.currentEvent,
                (current) => current.slug === event.slug
              )
            )
            .children(event.name)
        )
      ),
    h.svg
      .attrs({ fill: "currentColor", viewBox: "0 0 20 20" })
      .class(
        "pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-foreground-muted"
      )
      .children(
        h.path.attrs({
          "clip-rule": "evenodd",
          d: "M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z",
          "fill-rule": "evenodd",
        })
      )
  );
};

const eventCategories = (
  h: H,
  options: Readonly<{
    chrome: PanelChromeFlags;
    collapsed: readonly PanelCategory[];
    slug: string;
    t: Translator;
  }>
) => {
  const { slug, collapsed } = options;
  const { t, tc } = options.t;
  const active = options.chrome.activeNav;

  return [
    SidebarLink(
      h,
      {
        href: eventIndexPath(slug),
        icon: homeOutline,
        key: "index",
        label: t("Dashboard"),
      },
      active
    ),
    Category(h, {
      foldable: true,
      active,
      collapsed,
      key: "program",
      label: t("Program"),
      links: [
        {
          href: eventPath(slug, "cfp/"),
          icon: rectangleStackOutline,
          key: "cfp",
          label: t("Session configuration"),
        },
        {
          href: eventPath(slug, "proposals/"),
          icon: documentTextOutline,
          key: "proposals",
          label: t("Proposals"),
        },
        {
          href: eventPath(slug, "facilitators/"),
          icon: userGroupOutline,
          key: "facilitators",
          label: t("Facilitators"),
        },
        {
          href: eventPath(slug, "discounts/"),
          icon: receiptPercentOutline,
          label: t("Discounts"),
        },
        {
          href: eventPath(slug, "import/"),
          icon: arrowDownTrayOutline,
          label: t("Google Docs Import"),
        },
      ],
    }),
    Category(h, {
      foldable: true,
      active,
      collapsed,
      key: "schedule",
      label: tc("Sidebar category", "Schedule"),
      links: [
        {
          href: eventPath(slug, "venues/"),
          icon: buildingOffice2Outline,
          key: "venues",
          label: t("Venues"),
        },
        {
          href: `/event/${slug}/maps/`,
          icon: mapOutline,
          label: t("Maps"),
          newTab: true,
        },
        {
          href: eventPath(slug, "tracks/"),
          icon: tagOutline,
          key: "tracks",
          label: t("Tracks"),
        },
        {
          href: eventPath(slug, "timetable/"),
          icon: calendarDaysOutline,
          key: "timetable",
          label: t("Schedule"),
        },
        {
          href: eventPath(slug, "export/"),
          icon: arrowUpTrayOutline,
          label: t("Konwencik export"),
        },
        {
          href: `/event/${slug}/print/`,
          icon: printerOutline,
          label: t("Print Materials"),
          newTab: true,
        },
      ],
    }),
    Category(h, {
      foldable: true,
      active,
      collapsed,
      key: "live",
      label: tc("Sidebar category", "Live"),
      links: [
        {
          href: eventPath(slug, "errata/"),
          icon: megaphoneOutline,
          label: t("Errata"),
        },
      ],
    }),
    Category(h, {
      foldable: true,
      active,
      collapsed,
      key: "sales",
      label: tc("Sidebar category", "Sales"),
      links: [
        {
          href: eventPath(slug, "tickets/"),
          icon: ticketOutline,
          label: t("Tickets"),
        },
      ],
    }),
    Category(h, {
      foldable: true,
      active,
      collapsed,
      key: "settings",
      label: t("Settings"),
      links: [
        {
          href: eventPath(slug, "settings/"),
          icon: cog6ToothOutline,
          key: "settings",
          label: t("Event Settings"),
        },
        {
          href: eventPath(slug, "bans/"),
          icon: noSymbolOutline,
          label: t("Bans"),
        },
      ],
    }),
  ];
};

const sphereLinks = (t: Translator["t"]): readonly LinkSpec[] => [
  { href: "/multiverse/panel/team/", icon: keyOutline, label: t("Team") },
  {
    href: "/multiverse/panel/guilds/",
    icon: identificationOutline,
    label: t("Guilds"),
  },
  {
    href: "/multiverse/panel/",
    icon: cog6ToothOutline,
    key: "sphere-settings",
    label: t("Sphere settings"),
  },
];

const Sidebar = (
  h: H,
  options: Readonly<{
    chrome: PanelChromeFlags;
    collapsed: readonly PanelCategory[];
    isOpen: boolean;
    t: Translator;
  }>
) => {
  const { chrome, t } = options;
  const active = chrome.activeNav;

  return h.aside
    .id("sidebar")
    .class(
      cx(
        "transition-transform duration-300 ease-in-out scrollbar-none w-64 lg:folded:w-16 overflow-x-hidden overflow-y-auto border-r border-border bg-bg-tertiary text-foreground dark:bg-bg-secondary flex-shrink-0 fixed inset-y-0 left-0 z-50 lg:translate-x-0 lg:sticky lg:inset-auto lg:top-0 lg:z-auto lg:max-h-screen",
        !options.isOpen && "-translate-x-full"
      )
    )
    .children(
      h.div
        .class(
          "sticky top-0 z-10 flex items-center pt-4 justify-end gap-1 lg:folded:flex-col lg:folded:pt-2 lg:folded:justify-center bg-bg-tertiary p-2 dark:bg-bg-secondary"
        )
        .children(
          EventSelector(h, { chrome, t }),
          NewEventLink(h, {
            active,
            iconOnly: chrome.events.length > 0,
            label: t.t("New event"),
          }),
          h.button
            .id("sidebarFoldBtn")
            .attrs({
              "aria-label": t.t("Toggle sidebar"),
              "data-action": "toggle-fold",
              title: t.t("Toggle sidebar"),
              type: "button",
            })
            .class(
              "hidden lg:inline-flex items-center justify-center p-2 text-foreground-muted hover:text-foreground hover:bg-bg-secondary dark:hover:bg-bg-tertiary rounded-lg transition flex-shrink-0"
            )
            .on("click", PanelSidebarMessage.ClickedFold())
            .children(SidebarGlyph(h, "size-5"))
        ),
      h.nav
        .attr("aria-label", t.t("Panel sections"))
        .class("px-2 pb-2 gap-0.5 flex flex-col")
        .children(
          Option.isSome(chrome.currentEvent) &&
            eventCategories(h, {
              chrome,
              collapsed: options.collapsed,
              slug: chrome.currentEvent.value.slug,
              t,
            }),
          Category(h, {
            active,
            collapsed: options.collapsed,
            extraClass:
              "not-first:mt-4 not-first:pt-2 not-first:border-t not-first:border-border",
            foldable: Option.isSome(chrome.currentEvent),
            key: "sphere",
            label: t.t("Sphere"),
            links: sphereLinks(t.t),
          })
        )
    );
};

export const PanelSidebar = Html.component({
  message: PanelSidebarMessage,
  model: Schema.Struct({
    collapsed: Schema.Array(PanelCategory),
    isOpen: Schema.Boolean,
  }),
  name: "PanelSidebar",
  props: PanelSidebarProps,
}).make({
  init: ($) =>
    $.set({ collapsed: [], isOpen: false }).run(ReadStoredCategories.make()),
  subscriptions: ($) => [
    HtmlSubscription.onCustomEvent(SIDEBAR_EVENT, ({ detail }) =>
      detail === "open"
        ? PanelSidebarMessage.OpenedSidebar()
        : PanelSidebarMessage.ClosedSidebar()
    ),
    $.model.isOpen &&
      HtmlSubscription.onDocument(
        "keydown",
        ({ key }) =>
          key === "Escape" ? PanelSidebarMessage.PressedEscape() : undefined,
        { preventDefault: true }
      ),
  ],
  update: {
    ChangedEvent: ($, { slug }) =>
      $.run(LoadPanelPage.make({ href: eventIndexPath(slug) })),
    ClickedCategory: ($, { category }) => {
      const collapsed = $.model.collapsed.includes(category)
        ? $.model.collapsed.filter((known) => known !== category)
        : [...$.model.collapsed, category];

      return $.evolve({ collapsed }).run(
        StoreCategory.make({
          category,
          collapsed: collapsed.includes(category),
        })
      );
    },
    ClickedFold: ($) => $.run(ToggleFold.make()),
    ClosedSidebar: ($) => $.evolve({ isOpen: false }),
    LoadedStoredCategories: ($, { collapsed }) => $.evolve({ collapsed }),
    OpenedSidebar: ($) => $.evolve({ isOpen: true }),
    PressedEscape: ($) => $.evolve({ isOpen: false }),
    StoredChrome: ($) => $.model,
  },
  view: (h, model) => {
    const t = translator(h.props.chrome.locale);

    return h.div.class("contents").children(
      h.button
        .id("sidebarOverlay")
        .attrs({
          "aria-label": t.t("Close navigation"),
          "data-action": "toggle-sidebar",
          type: "button",
        })
        .class(
          cx(
            "transition-opacity duration-300 ease-in-out fixed inset-0 bg-black/50 z-40 lg:hidden w-full h-full cursor-default",
            !model.isOpen && "hidden"
          )
        )
        .on("click", PanelSidebarMessage.ClosedSidebar()),
      Sidebar(h, {
        chrome: h.props.chrome,
        collapsed: model.collapsed,
        isOpen: model.isOpen,
        t,
      })
    );
  },
});
