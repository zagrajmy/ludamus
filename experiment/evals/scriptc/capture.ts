import { copyFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";

import { Clock, Effect, Layer, Option, Schema } from "effect";

import { configLayer } from "../../packages/core/src/app-config.ts";
import { EventPage } from "../../packages/core/src/event-page/event-page.ts";
import { readEventPage } from "../../packages/core/src/event-page/read-event-page.ts";
import { SphereChromeRow } from "../../packages/core/src/feed.ts";
import { CurrentSphere } from "../../packages/core/src/ports/current-sphere.ts";
import { ShellStore } from "../../packages/core/src/ports/shell-store.ts";
import { SphereId } from "../../packages/core/src/sphere.ts";
import { DatabaseLive } from "../../packages/database/src/index.ts";
import { ShellStoreLive } from "../../packages/database/src/shell-store.ts";

const { values } = parseArgs({
  options: {
    database: { type: "string" },
    out: { type: "string" },
    port: { default: "8031", type: "string" },
    seed: { type: "string" },
    slug: { default: "kapitularz-2025-anonymized", type: "string" },
  },
});

const required = (name: string, value: string | undefined) => {
  if (value === undefined) {
    throw new Error(`--${name} is required`);
  }

  return value;
};

const database = required("database", values.database);

const host = `localhost:${values.port}`;

copyFileSync(required("seed", values.seed), database);

const retarget = new DatabaseSync(database);

retarget.exec(
  `UPDATE django_site SET domain = replace(domain, 'localhost:8000', '${host}') WHERE domain LIKE '%localhost:8000'`
);

retarget.close();

const capture = Effect.gen(function* captureEventPage() {
  const nowMillis = yield* Clock.currentTimeMillis;
  const shells = yield* ShellStore;
  const sphere = yield* shells.sphereByDomain(host);
  const rootSphere = yield* shells.sphereBySite(1);

  if (Option.isNone(sphere) || Option.isNone(rootSphere)) {
    return yield* Effect.die(new Error(`no sphere is served at ${host}`));
  }

  const page = yield* readEventPage.handler({ slug: values.slug }).pipe(
    Effect.provideService(CurrentSphere, {
      domain: sphere.value.domain,
      id: SphereId.make(sphere.value.id),
      name: sphere.value.name,
    })
  );

  return {
    host,
    nowMillis,
    page: yield* Schema.encodeEffect(Schema.toCodecJson(EventPage))(page),
    rootSphere: yield* Schema.encodeEffect(Schema.toCodecJson(SphereChromeRow))(
      rootSphere.value
    ),
    slug: values.slug,
    sphere: yield* Schema.encodeEffect(Schema.toCodecJson(SphereChromeRow))(
      sphere.value
    ),
  };
});

const layer = ShellStoreLive.pipe(
  Layer.provideMerge(DatabaseLive),
  Layer.provide(
    configLayer({ DATABASE_PATH: database, SECRET_KEY: "e2e-secret-key" })
  )
);

const encoded = await Effect.runPromise(
  capture.pipe(Effect.provide(layer), Effect.scoped)
);

writeFileSync(
  required("out", values.out),
  `${JSON.stringify(encoded, undefined, 1)}\n`
);
