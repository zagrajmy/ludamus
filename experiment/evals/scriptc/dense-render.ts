import { readFileSync } from "node:fs";

import { Effect, Layer, ManagedRuntime, Option, Schema } from "effect";
import { Digest } from "effect/crypto";

import { EffectUiPage } from "../../apps/web/src/server/effect-ui/page.ts";
import { renderEffectUiDocument } from "../../apps/web/src/server/effect-ui/render.ts";
import type { EffectUiAssets } from "../../apps/web/src/server/effect-ui/render.ts";
import { loadEventPage } from "../../apps/web/src/server/pages/event-page.ts";
import { loadRequestContext } from "../../apps/web/src/server/request-context.ts";
import { loadShellFlags } from "../../apps/web/src/server/shell.ts";
import { SessionResolver } from "../../packages/auth/src/session-resolver.ts";
import { EventPage } from "../../packages/core/src/event-page/event-page.ts";
import { SphereChromeRow } from "../../packages/core/src/feed.ts";
import { BookmarkStore } from "../../packages/core/src/ports/bookmark-store.ts";
import { EnrollmentConfigStore } from "../../packages/core/src/ports/enrollment-config-store.ts";
import { EventStore } from "../../packages/core/src/ports/event-store.ts";
import { FieldStore } from "../../packages/core/src/ports/field-store.ts";
import { NotificationStore } from "../../packages/core/src/ports/notification-store.ts";
import { ParticipationStore } from "../../packages/core/src/ports/participation-store.ts";
import { SessionStore } from "../../packages/core/src/ports/session-store.ts";
import { ShellStore } from "../../packages/core/src/ports/shell-store.ts";
import { UserDirectory } from "../../packages/core/src/ports/user-store.ts";
import type { PageRenderer } from "./bench-loop.ts";
import { fixedClock } from "./fixed-clock.ts";

const Captured = Schema.Struct({
  host: Schema.String,
  nowMillis: Schema.Finite,
  page: EventPage,
  rootSphere: SphereChromeRow,
  slug: Schema.String,
  sphere: SphereChromeRow,
});

const EntryAssetsSchema = Schema.Struct({
  entryScript: Schema.String,
  modulePreloads: Schema.Array(Schema.String),
  stylesheets: Schema.Array(Schema.String),
});

const AssetsSchema = Schema.Struct({
  about: EntryAssetsSchema,
  "event-page": EntryAssetsSchema,
  "events-feed": EntryAssetsSchema,
  landing: EntryAssetsSchema,
  panel: EntryAssetsSchema,
  propose: EntryAssetsSchema,
  static: EntryAssetsSchema,
  task: EntryAssetsSchema,
});

export const openDensePage = (paths: {
  readonly assets: string;
  readonly data: string;
}): PageRenderer => {
  const captured = Schema.decodeSync(
    Schema.fromJsonString(Schema.toCodecJson(Captured))
  )(readFileSync(paths.data, "utf-8"));

  const assets: EffectUiAssets = Schema.decodeSync(
    Schema.fromJsonString(AssetsSchema)
  )(readFileSync(paths.assets, "utf-8"));

  const { page } = captured;

  const StoresFromJson = Layer.mergeAll(
    Layer.mock(ShellStore, {
      sphereByDomain: (domain) =>
        Effect.succeed(
          domain === captured.host
            ? Option.some(captured.sphere)
            : Option.none<SphereChromeRow>()
        ),
      sphereBySite: () => Effect.succeedSome(captured.rootSphere),
    }),
    Layer.mock(SessionResolver, {
      fromCookieHeader: () => Effect.succeedNone,
    }),
    Layer.mock(EventStore, { readBySlug: () => Effect.succeed(page.event) }),
    Layer.mock(SessionStore, {
      listScheduledCards: () => Effect.succeed(page.sessions),
    }),
    Layer.mock(FieldStore, {
      listSessionFields: () => Effect.succeed(page.filterFields),
    }),
    Layer.mock(EnrollmentConfigStore, {
      listByEvent: () => Effect.succeed(page.enrollmentWindows),
    }),
    Layer.mock(BookmarkStore, {
      counts: () => Effect.succeed(page.bookmarkCounts),
    }),
    Layer.mock(UserDirectory, {}),
    Layer.mock(ParticipationStore, {}),
    Layer.mock(NotificationStore, {}),
    Digest.layerWebCrypto
  );

  const runtime = ManagedRuntime.make(StoresFromJson);

  const url = `http://${captured.host}/event/${captured.slug}/`;

  const renderDensePage = Effect.gen(function* renderDensePage() {
    const context = yield* loadRequestContext(
      new Request(url, { headers: { host: captured.host } }),
      captured.sphere
    );

    const flags = yield* loadEventPage(context, captured.slug);

    if (Option.isNone(flags)) {
      return yield* Effect.die(new Error(`${captured.slug} is not open`));
    }

    const shell = yield* loadShellFlags(context);

    return yield* renderEffectUiDocument({
      assets,
      page: EffectUiPage.EventPage({ flags: flags.value }),
      shell,
    });
  }).pipe(fixedClock(captured.nowMillis));

  return {
    dispose: async () => {
      await runtime.dispose();
    },
    render: async () => await runtime.runPromise(renderDensePage),
  };
};
