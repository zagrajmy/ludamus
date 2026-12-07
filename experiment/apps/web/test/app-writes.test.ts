import { NodeServices } from "@effect/platform-node";
import { describe, expect, layer } from "@effect/vitest";
import { SessionResolverLive } from "@zagrajmy/auth";
import { configLayer } from "@zagrajmy/core";
import { ShellStore } from "@zagrajmy/core/ports/shell-store";
import { DatabaseTest } from "@zagrajmy/database/database-test";
import { FeedStoreLive } from "@zagrajmy/database/feed-store";
import { LandingStoreLive } from "@zagrajmy/database/landing-store";
import { ShellStoreLive } from "@zagrajmy/database/shell-store";
import { Effect, Layer, Schema } from "effect";
import { Digest } from "effect/crypto";
import { SqlClient } from "effect/sql/SqlClient";

import { findRoute } from "../src/app/page.js";
import { routes } from "../src/app/routes.js";
import { instantFromMillis } from "../src/server/format/instant.js";
import { translator } from "../src/ui/i18n.js";

const TestLive = Layer.mergeAll(
  SessionResolverLive,
  FeedStoreLive,
  LandingStoreLive,
  ShellStoreLive,
  Digest.layerWebCrypto
).pipe(
  Layer.provideMerge(DatabaseTest),
  Layer.provideMerge(
    configLayer({ DATABASE_PATH: "unused.sqlite3", SECRET_KEY: "unused" })
  ),
  Layer.provideMerge(NodeServices.layer)
);

const scalar = (query: string) =>
  SqlClient.pipe(
    Effect.flatMap((sql) => sql.unsafe(query)),
    Effect.flatMap(
      Schema.decodeUnknownEffect(
        Schema.Array(
          Schema.Struct({ value: Schema.Union([Schema.Finite, Schema.String]) })
        )
      )
    ),
    Effect.map((rows) => rows.map((row) => row.value))
  );

const FOREIGN_SPACE = `SELECT space.id AS value FROM space
  JOIN event ON event.id = space.event_id
  WHERE event.slug <> 'thornwood-days' ORDER BY space.id LIMIT 1`;

const postAsManager = (path: string, body: Readonly<Record<string, string>>) =>
  Effect.gen(function* postForm() {
    const shells = yield* ShellStore;
    const sphere = yield* shells.sphereBySite(1);

    const [managerId] = yield* scalar(
      "SELECT id AS value FROM user WHERE username = 'e2e-manager'"
    );

    const request = new Request(`http://localhost:8000${path}`, {
      body: new URLSearchParams(body),
      headers: { "content-type": "application/x-www-form-urlencoded" },
      method: "POST",
    });

    const handler = yield* Effect.fromOption(findRoute(routes, request));
    const root = yield* Effect.fromOption(sphere);

    const response = yield* handler({
      hasPanelAccess: true,
      host: "localhost:8000",
      isRootSphere: true,
      now: instantFromMillis(0),
      request,
      rootSphere: root,
      scheme: "http:",
      sphere: root,
      translator: translator("en"),
      url: new URL(request.url),
      viewer: yield* shells.viewer({
        sphereId: root.id,
        userId: Number(managerId),
      }),
    });

    return yield* Effect.fromOption(response);
  });

describe("panel writes through the route table", () => {
  layer(TestLive)((it) => {
    it.effect(
      "editing or deleting a space of another event redirects and writes nothing",
      () =>
        Effect.gen(function* foreignSpace() {
          const [id] = yield* scalar(FOREIGN_SPACE);

          const before = yield* scalar(
            "SELECT name AS value FROM space ORDER BY id"
          );

          const edit = yield* postAsManager(
            `/panel/event/thornwood-days/venues/${String(id)}/edit/`,
            { capacity: "", description: "", location: "", name: "Hijacked" }
          );

          const removal = yield* postAsManager(
            `/panel/event/thornwood-days/venues/${String(id)}/delete/`,
            {}
          );

          expect([edit.status, edit.headers.get("location")]).toStrictEqual([
            302,
            "/panel/event/thornwood-days/venues/",
          ]);
          expect([
            removal.status,
            removal.headers.get("location"),
          ]).toStrictEqual([302, "/panel/event/thornwood-days/venues/"]);
          expect(
            yield* scalar("SELECT name AS value FROM space ORDER BY id")
          ).toStrictEqual(before);
        })
    );

    it.effect(
      "a track form naming a space or track of another event writes nothing",
      () =>
        Effect.gen(function* foreignTrack() {
          const [space] = yield* scalar(FOREIGN_SPACE);

          const before = yield* scalar(
            "SELECT name AS value FROM track ORDER BY id"
          );

          const create = yield* postAsManager(
            "/panel/event/thornwood-days/tracks/create/",
            { name: "Lantern Stories", spaceIds: String(space) }
          );

          const edit = yield* postAsManager(
            "/panel/event/thornwood-days/tracks/adventure/edit/",
            { name: "Hijacked" }
          );

          const removal = yield* postAsManager(
            "/panel/event/thornwood-days/tracks/adventure/delete/",
            {}
          );

          expect(create.status).toBe(200);
          expect(yield* Effect.promise(() => create.text())).toContain(
            "Choose spaces from this event and managers from this sphere."
          );
          expect(
            [edit, removal].map((reply) => [
              reply.status,
              reply.headers.get("location"),
            ])
          ).toStrictEqual([
            [302, "/panel/event/thornwood-days/tracks/"],
            [302, "/panel/event/thornwood-days/tracks/"],
          ]);
          expect(
            yield* scalar("SELECT name AS value FROM track ORDER BY id")
          ).toStrictEqual(before);
        })
    );
  });
});
