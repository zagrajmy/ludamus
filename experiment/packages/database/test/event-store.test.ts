import { describe, expect, layer } from "@effect/vitest";
import { EventStore } from "@zagrajmy/core";
import { DateTime, Effect, Exit, Schema } from "effect";

import { sphereIdOf } from "./seed-keys.js";
import { countSphereEvents, seedNow, slugsStartingLast } from "./seed.js";
import { DatabaseTest } from "./support/database-test.js";

const LooseSphereId = Schema.Finite.pipe(Schema.brand("SphereId"));

layer(DatabaseTest)("EventStore", (it) => {
  describe("feed visibility hides what Django's listed_events hides", () => {
    it.effect("lists every root event but the one unlisted sneak peek", () =>
      Effect.gen(function* step1() {
        const rootSphere = yield* sphereIdOf("localhost:8000");
        const events = yield* EventStore;

        const feed = yield* events.listForFeed({
          includeHidden: false,
          now: yield* seedNow,
          sphereId: rootSphere,
        });

        expect(feed).toHaveLength((yield* countSphereEvents(rootSphere)) - 1);
        expect(feed.map((event) => event.slug)).not.toContain(
          "root-sneak-peek"
        );
      })
    );

    it.effect(
      "adds only the unlisted root-sneak-peek when hidden events are included",
      () =>
        Effect.gen(function* step2() {
          const rootSphere = yield* sphereIdOf("localhost:8000");
          const events = yield* EventStore;
          const now = yield* seedNow;

          const listed = yield* events.listForFeed({
            includeHidden: false,
            now,
            sphereId: rootSphere,
          });

          const all = yield* events.listForFeed({
            includeHidden: true,
            now,
            sphereId: rootSphere,
          });

          const listedSlugs = new Set(listed.map((event) => event.slug));

          expect(all).toHaveLength(yield* countSphereEvents(rootSphere));
          expect(
            all
              .filter((event) => !listedSlugs.has(event.slug))
              .map((event) => event.slug)
          ).toEqual(["root-sneak-peek"]);
        })
    );

    it.effect(
      "orders by start time, past-convention first and an event of the latest start last",
      () =>
        Effect.gen(function* step3() {
          const rootSphere = yield* sphereIdOf("localhost:8000");
          const events = yield* EventStore;

          const feed = yield* events.listForFeed({
            includeHidden: false,
            now: yield* seedNow,
            sphereId: rootSphere,
          });

          const starts = feed.map((event) =>
            DateTime.toEpochMillis(event.startTime)
          );

          expect(feed[0]?.slug).toBe("past-convention");
          expect(yield* slugsStartingLast(rootSphere)).toContain(
            feed.at(-1)?.slug
          );
          expect(starts).toEqual(
            starts.toSorted((left, right) => left - right)
          );
        })
    );

    it.effect("counts only public scheduled sessions per event", () =>
      Effect.gen(function* step4() {
        const rootSphere = yield* sphereIdOf("localhost:8000");
        const events = yield* EventStore;

        const feed = yield* events.listForFeed({
          includeHidden: false,
          now: yield* seedNow,
          sphereId: rootSphere,
        });

        const counts = Object.fromEntries(
          feed.map((event) => [event.slug, event.sessionCount])
        );

        expect(counts["autumn-open"]).toBe(3);
        expect(counts["worst-case"]).toBe(7);
        expect(counts["kapitularz-2025-anonymized"]).toBe(112);
        expect(counts["past-convention"]).toBe(2);
      })
    );
  });

  describe("scoping", () => {
    it.effect("does not find another sphere's event by slug", () =>
      Effect.gen(function* step5() {
        const rootSphere = yield* sphereIdOf("localhost:8000");
        const crewSphere = yield* sphereIdOf("crew.localhost:8000");
        const events = yield* EventStore;

        const foreign = yield* Effect.exit(
          events.readBySlug({ slug: "crew-open-night", sphereId: rootSphere })
        );

        const own = yield* events.readBySlug({
          slug: "crew-open-night",
          sphereId: crewSphere,
        });

        expect(Exit.isFailure(foreign) && foreign.cause.toString()).toContain(
          "NotFound"
        );
        expect(own.sphereId).toBe(crewSphere);
      })
    );

    it.effect("rejects a non-integer sphere id before querying", () =>
      Effect.gen(function* step6() {
        const events = yield* EventStore;

        const looseId = yield* Schema.decodeEffect(LooseSphereId)(1.5);
        const error = yield* Effect.flip(events.listBySphere(looseId));

        expect(error._tag).toBe("InvalidStoreInput");
      })
    );
  });
});
