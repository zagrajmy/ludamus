import { NavbarNotifications } from "@zagrajmy/core/notification";
import { Option, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { cx } from "../../../ui/cx.js";
import { Locale, translator } from "../../../ui/i18n.js";
import type { Translator } from "../../../ui/i18n.js";
import type { IconData } from "../../../ui/icon.js";
import {
  arrowRightOnRectangleOutline,
  bellOutline,
  homeOutline,
  megaphoneOutline,
  squares2x2Outline,
  userCircleOutline,
} from "../../../ui/icons.js";
import { NOTIFICATIONS_PATH, notificationOpenPath } from "../../../ui/paths.js";
import { ShellLinks, ShellViewer } from "../../shell/flags.js";
import { Avatar } from "../kit/avatar.js";
import { Icon } from "../kit/icon.js";
import { DisclosureMenu, MenuSurface } from "../kit/menu.js";

export const ViewerMenusMessage = UiSchema.TaggedEnum({
  FailedLoadAvatar: {},
  ToggledAccountMenu: { isOpen: Schema.Boolean },
  ToggledNotificationsMenu: { isOpen: Schema.Boolean },
});

type Message = typeof ViewerMenusMessage.Type;

type H = Html.H<Message>;

export const ViewerMenusProps = Schema.Struct({
  links: ShellLinks,
  locale: Locale,
  notifications: Schema.OptionFromOptional(NavbarNotifications),
  viewer: ShellViewer,
});

const menuItemClass =
  "flex items-center gap-1.5 px-3.5 py-2.75 text-sm transition-colors duration-150 hover:bg-bg-tertiary text-foreground-secondary";

const MenuItem = (
  h: H,
  options: Readonly<{
    extraClass?: string;
    href: string;
    icon: IconData;
    label: string;
  }>
) =>
  h.a
    .key(options.href)
    .attr("href", options.href)
    .class(menuItemClass, options.extraClass)
    .children(Icon(h, options.icon, "w-4 h-4 opacity-60"), options.label);

const surfaceClass =
  "rounded-lg shadow-lg border bg-bg-secondary border-border shadow-(--shadow-elevated)";

const NotificationsMenu = (
  h: H,
  options: Readonly<{
    isOpen: boolean;
    notifications: NavbarNotifications;
    t: Translator;
  }>
) => {
  const { t } = options.t;
  const { items, unreadCount } = options.notifications;

  return DisclosureMenu(h, {
    id: "navbar-notifications-panel",
    isOpen: options.isOpen,
    onToggle: (isOpen) =>
      ViewerMenusMessage.ToggledNotificationsMenu({ isOpen }),
    panel: MenuSurface(h, {
      children: [
        h.div
          .class(
            "px-3.5 py-2.5 border-b rounded-t-lg border-border flex items-center justify-between gap-2"
          )
          .children(
            h.p
              .class("text-sm font-medium text-foreground-primary mb-0")
              .children(t("Notifications"))
          ),
        ...(items.length === 0
          ? [
              h.p
                .class("px-3.5 py-4 text-sm text-foreground-secondary mb-0")
                .children(t("No notifications yet.")),
            ]
          : items.map((item) =>
              h.a
                .key(String(item.id))
                .attr("href", notificationOpenPath(item.id))
                .class(
                  "block px-3.5 py-3 text-sm border-b last:border-b-0 transition-colors duration-150 hover:bg-bg-tertiary border-border",
                  !item.isRead && "bg-bg-tertiary/40"
                )
                .children(
                  h.span
                    .class("block font-medium text-foreground-primary")
                    .children(item.title),
                  item.body !== "" &&
                    h.span
                      .class(
                        "block text-xs mt-0.5 text-foreground-secondary line-clamp-2"
                      )
                      .children(item.body)
                )
            )),
        h.a
          .attr("href", NOTIFICATIONS_PATH)
          .class(
            "block px-3.5 py-2.5 text-sm text-center rounded-b-lg font-medium transition-colors duration-150 text-foreground-secondary hover:text-foreground-primary hover:bg-bg-tertiary"
          )
          .children(t("View all")),
      ],
      extraClass: cx("w-72", surfaceClass),
      isOpen: options.isOpen,
    }),
    panelClass: "absolute right-0 top-full mt-2 z-50",
    trigger: [
      Icon(h, bellOutline, "w-5 h-5"),
      unreadCount > 0 &&
        h.span
          .class(
            "absolute -top-1 -right-1 min-w-5 h-5 px-1 rounded-full bg-coral-500 text-white text-xs font-semibold flex items-center justify-center"
          )
          .children(unreadCount > 99 ? "99+" : String(unreadCount)),
    ],
    triggerClass:
      "relative w-9 h-9 rounded-full flex items-center justify-center cursor-pointer transition-colors duration-150 hover:bg-bg-tertiary focus:outline-none focus-visible:bg-bg-tertiary text-foreground-secondary hover:text-foreground-primary",
    triggerLabel:
      unreadCount === 0
        ? t("Notifications")
        : `${t("Notifications")} (${unreadCount} ${t("unread")})`,
  });
};

const AccountMenu = (
  h: H,
  options: Readonly<{
    isAvatarBroken: boolean;
    isOpen: boolean;
    props: typeof ViewerMenusProps.Type;
    t: Translator;
  }>
) => {
  const { links, viewer } = options.props;
  const { t } = options.t;
  const displayName = viewer.name === "" ? t("User") : viewer.name;

  return DisclosureMenu(h, {
    hover: true,
    id: "navbar-profile-panel",
    isOpen: options.isOpen,
    onToggle: (isOpen) => ViewerMenusMessage.ToggledAccountMenu({ isOpen }),
    panel: h.div.children(
      h.span
        .attr("aria-hidden", "true")
        .class(
          "absolute right-0 -top-2 block h-2 w-48 pointer-events-auto [clip-path:polygon(81.25%_0,100%_0,100%_100%,0_100%)]"
        ),
      MenuSurface(h, {
        children: [
          h.div
            .class("px-3.5 py-2.5 border-b rounded-t-lg border-border")
            .children(
              h.p
                .class("text-sm font-medium truncate text-foreground-primary")
                .attrs({ "data-ph-block": "", title: displayName })
                .children(displayName),
              h.p
                .class("text-xs truncate mt-0.5 text-foreground-secondary")
                .attrs({ "data-ph-block": "", title: viewer.email })
                .children(viewer.email)
            ),
          Option.isSome(links.panel) &&
            MenuItem(h, {
              href: links.panel.value,
              icon: squares2x2Outline,
              label: t("Panel"),
            }),
          MenuItem(h, {
            href: links.dashboard,
            icon: homeOutline,
            label: t("Your dashboard"),
          }),
          Option.isSome(links.board) &&
            MenuItem(h, {
              href: links.board.value,
              icon: megaphoneOutline,
              label: t("Board"),
            }),
          MenuItem(h, {
            href: links.profile,
            icon: userCircleOutline,
            label: t("Edit profile"),
          }),
          MenuItem(h, {
            extraClass: "border-t rounded-b-lg border-border",
            href: links.logout,
            icon: arrowRightOnRectangleOutline,
            label: t("Log out"),
          }),
        ],
        extraClass: cx("w-48", surfaceClass),
        isOpen: options.isOpen,
        origin: "origin-[10.875rem_-0.5rem]",
      })
    ),
    panelClass: "absolute right-0 top-full mt-2 z-50",
    trigger: [
      Avatar(h, {
        isImageBroken: options.isAvatarBroken,
        onImageError: ViewerMenusMessage.FailedLoadAvatar(),
        person: { avatarUrl: viewer.avatarUrl, name: viewer.name },
        size: "size-10",
      }),
    ],
    triggerClass:
      "relative w-9 h-9 rounded-full bg-neutral-800 flex items-center justify-center cursor-pointer transition-shadow duration-150 ring-2 ring-transparent hover:ring-coral-500/30 focus:outline-none focus:ring-coral-500/50 before:absolute before:-inset-1 before:content-['']",
    triggerLabel: t("Account menu"),
  });
};

export const ViewerMenus = Html.component({
  message: ViewerMenusMessage,
  model: Schema.Struct({
    isAccountMenuOpen: Schema.Boolean,
    isAvatarBroken: Schema.Boolean,
    isNotificationsOpen: Schema.Boolean,
  }),
  name: "ViewerMenus",
  props: ViewerMenusProps,
}).make({
  init: () => ({
    isAccountMenuOpen: false,
    isAvatarBroken: false,
    isNotificationsOpen: false,
  }),
  update: {
    FailedLoadAvatar: ($) => $.evolve({ isAvatarBroken: true }),
    ToggledAccountMenu: ($, { isOpen }) =>
      $.evolve({ isAccountMenuOpen: isOpen }),
    ToggledNotificationsMenu: ($, { isOpen }) =>
      $.evolve({ isNotificationsOpen: isOpen }),
  },
  view: (h, model) => {
    const t = translator(h.props.locale);

    return h.div.class("flex items-center gap-2").children(
      Option.isSome(h.props.notifications) &&
        NotificationsMenu(h, {
          isOpen: model.isNotificationsOpen,
          notifications: h.props.notifications.value,
          t,
        }),
      AccountMenu(h, {
        isAvatarBroken: model.isAvatarBroken,
        isOpen: model.isAccountMenuOpen,
        props: h.props,
        t,
      })
    );
  },
});
