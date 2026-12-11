import { publicDisplayName } from "@zagrajmy/core/contracts";
import type { ViewerChromeRow } from "@zagrajmy/core/feed";
import { NotificationStore } from "@zagrajmy/core/ports/notification-store";
import { Config, DateTime, Effect, Option } from "effect";
import { Digest } from "effect/crypto";

import type { ShellFlags, ShellViewer } from "../client/shell/flags.js";
import { readFlashes } from "./flash.js";
import {
  absoluteUrl,
  mediaUrl,
  rootOrigin,
  sphereOrigin,
} from "./request-context.js";
import type { RequestContext } from "./request-context.js";

const hex = (bytes: Uint8Array) =>
  [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");

const gravatarUrl = Effect.fn("Shell.gravatarUrl")(function* gravatarUrl(
  email: string
) {
  const normalized = email.trim().toLowerCase();

  if (normalized === "") {
    return Option.none<string>();
  }

  const digest = yield* (yield* Digest.Digest).digest(
    Digest.sha256,
    new TextEncoder().encode(normalized)
  );

  return Option.some(
    `https://www.gravatar.com/avatar/${hex(digest)}?s=64&d=blank`
  );
});

const shellViewer = Effect.fn("Shell.viewer")(function* shellViewer(
  viewer: ViewerChromeRow,
  hasPanelAccess: boolean
) {
  const avatarUrl =
    viewer.useGravatar === 1 || viewer.avatarUrl === ""
      ? yield* gravatarUrl(viewer.email)
      : Option.some(viewer.avatarUrl);

  const found: ShellViewer = {
    avatarUrl,
    email: viewer.email,
    hasPanelAccess,
    name: publicDisplayName(viewer) || viewer.username,
  };

  return found;
});

export const loadShellFlags = Effect.fn("Shell.load")(function* loadShellFlags(
  context: RequestContext
) {
  const supportEmail = yield* Config.String("SUPPORT_EMAIL").pipe(
    Config.withDefault("support@example.com")
  );

  const viewer = Option.isNone(context.viewer)
    ? Option.none<ShellViewer>()
    : Option.some(
        yield* shellViewer(context.viewer.value, context.hasPanelAccess)
      );

  const root = rootOrigin(context);

  const notifications = Option.isNone(context.viewer)
    ? Option.none()
    : Option.some(
        yield* (yield* NotificationStore)
          .navbar(context.viewer.value.id)
          .pipe(
            Effect.catch((error) =>
              Effect.logWarning("navbar notifications unavailable", error).pipe(
                Effect.as({ items: [], unreadCount: 0 })
              )
            )
          )
      );

  const flags: ShellFlags = {
    analyticsEnabled: false,
    flashes: readFlashes(context.request),
    isRootSphere: context.isRootSphere,
    links: {
      about: `${root}/about/`,
      board: Option.none(),
      brand: "/brand/",
      dashboard: `${root}/dashboard/`,
      home: `${root}/`,
      login: `/crowd/auth0/do/login?next=${encodeURIComponent(absoluteUrl(context))}`,
      logout: "/crowd/auth0/do/logout",
      panel: context.hasPanelAccess ? Option.some("/panel/") : Option.none(),
      profile: "/crowd/profile/",
      sphere: `${sphereOrigin(context)}/`,
    },
    locale: context.translator.locale,
    notifications,
    requestUrl: absoluteUrl(context),
    sphere: {
      domain: context.sphere.domain,
      logoUrl:
        context.sphere.logo === ""
          ? Option.none()
          : Option.some(mediaUrl(context.sphere.logo)),
      name: context.sphere.name,
    },
    supportEmail,
    viewer,
    year: DateTime.getPartUtc(
      DateTime.makeUnsafe(context.now.epochMillis),
      "year"
    ),
  };

  return flags;
});
