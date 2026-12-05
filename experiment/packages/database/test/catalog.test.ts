import { describe, expect, layer } from "@effect/vitest";
import {
  BookmarkStore,
  EnrollmentConfigStore,
  FacilitatorStore,
  FieldStore,
  ParticipationStore,
  ProposalCategoryStore,
  TrackStore,
  UserDirectory,
} from "@zagrajmy/core";
import { Duration, Effect, Option } from "effect";

import { DatabaseTest } from "../src/database-test.js";
import {
  categoryIdOf,
  eventIdOf,
  sessionIdOf,
  sphereIdOf,
  userIdOf,
} from "./seed-keys.js";

layer(DatabaseTest)("catalog reads", (it) => {
  describe("facilitators: alive only, Django's name ordering and live session counts", () => {
    it.effect("lists 72 kapitularz hosts and 11 worst-case facilitators", () =>
      Effect.gen(function* step1() {
        const facilitators = yield* FacilitatorStore;

        const kapitularz = yield* facilitators.listByEvent({
          eventId: yield* eventIdOf("kapitularz-2025-anonymized"),
          filters: {},
        });

        const overlong = yield* facilitators.listByEvent({
          eventId: yield* eventIdOf("worst-case"),
          filters: {},
        });

        expect(kapitularz).toHaveLength(72);
        expect(
          kapitularz
            .slice(0, 3)
            .map((item) => [item.displayName, item.sessionCount])
        ).toEqual([
          ["Host 001", 1],
          ["Host 002", 2],
          ["Host 003", 1],
        ]);
        expect(overlong).toHaveLength(11);
      })
    );

    it.effect("honours the row limit a picker asks for", () =>
      Effect.gen(function* step2() {
        const facilitators = yield* FacilitatorStore;

        const page = yield* facilitators.listByEvent({
          eventId: yield* eventIdOf("kapitularz-2025-anonymized"),
          filters: { limit: 5, sort: "-name" },
        });

        expect(page).toHaveLength(5);
        expect(page[0]?.displayName).toBe("Host 072");
      })
    );
  });

  describe("tracks", () => {
    it.effect("lists kapitularz tracks by name with their rooms", () =>
      Effect.gen(function* step3() {
        const tracks = yield* TrackStore;
        const kapitularz = yield* eventIdOf("kapitularz-2025-anonymized");
        const all = yield* tracks.listByEvent(kapitularz);
        const assigned = yield* tracks.listWithAssignments(kapitularz);

        expect(all.map((track) => track.name)).toEqual([
          "Contests",
          "Cosplay",
          "Miniature Painting",
          "Publisher Tables",
          "RPG",
          "Workshops",
        ]);
        expect(assigned[0]).toMatchObject({
          managerNames: [],
          name: "Contests",
          spaceNames: [
            "Contest Stage",
            "Lecture Room 1",
            "Lecture Room 2",
            "Lecture Room 3",
          ],
        });
      })
    );

    it.effect("hides private tracks from the public list", () =>
      Effect.gen(function* step4() {
        const tracks = yield* TrackStore;
        const sunhaven = yield* eventIdOf("sunhaven-festival");
        const all = yield* tracks.listByEvent(sunhaven);
        const shown = yield* tracks.listPublicByEvent(sunhaven);

        expect(all.length - shown.length).toBe(2);
      })
    );
  });

  describe("proposal categories and fields", () => {
    it.effect(
      "lists autumn-open categories by name and their proposal counts",
      () =>
        Effect.gen(function* step5() {
          const categories = yield* ProposalCategoryStore;

          const listed = yield* categories.listByEvent(
            yield* eventIdOf("autumn-open")
          );

          const stats = yield* categories.stats(yield* eventIdOf("worst-case"));

          expect(listed.map((category) => category.slug)).toEqual([
            "rpg-proposals",
            "roleplaying",
            "workshops",
          ]);
          expect(
            Duration.toHours(listed[0]?.offerClaimWindow ?? Duration.zero)
          ).toBe(24);
          expect(stats).toEqual([
            {
              acceptedCount: 1,
              categoryId: yield* categoryIdOf({
                event: "worst-case",
                slug: "sesja-rpg",
              }),
              proposalsCount: 3,
            },
            {
              acceptedCount: 1,
              categoryId: yield* categoryIdOf({
                event: "worst-case",
                slug: "larp",
              }),
              proposalsCount: 1,
            },
          ]);
        })
    );

    it.effect(
      "reads a category's field and slot requirements in their order",
      () =>
        Effect.gen(function* step6() {
          const categories = yield* ProposalCategoryStore;

          const openMic = yield* categories.readRequirements(
            yield* categoryIdOf({ event: "open-mic", slug: "open-mic" })
          );

          const slotted = yield* categories.readRequirements(
            yield* categoryIdOf({ event: "slot-con", slug: "blocks" })
          );

          expect(
            openMic.sessionFields.map((item) => [
              item.field.slug,
              item.isRequired,
              item.field.options.length,
            ])
          ).toEqual([
            ["tone", true, 2],
            ["triggers", false, 2],
            ["system", true, 0],
          ]);
          expect(slotted.timeSlots).toEqual([]);
        })
    );

    it.effect("scopes a category to its event", () =>
      Effect.gen(function* step7() {
        const categories = yield* ProposalCategoryStore;

        const error = yield* Effect.flip(
          categories.readInEvent({
            eventId: yield* eventIdOf("worst-case"),
            id: yield* categoryIdOf({ event: "open-mic", slug: "open-mic" }),
          })
        );

        expect(error._tag).toBe("NotFound");
      })
    );

    it.effect(
      "lists session fields in the organizer's order with their options",
      () =>
        Effect.gen(function* step8() {
          const fields = yield* FieldStore;

          const listed = yield* fields.listSessionFields(
            yield* eventIdOf("autumn-open")
          );

          expect(
            listed.map((field) => [field.slug, field.options.length])
          ).toEqual([
            ["mood", 2],
            ["tone", 3],
            ["format", 1],
          ]);
        })
    );
  });

  describe("enrollment reads", () => {
    it.effect(
      "finds the user who has another confirmed seat at the same hour",
      () =>
        Effect.gen(function* step9() {
          const participations = yield* ParticipationStore;

          const tester = yield* userIdOf("e2e-tester");

          const conflicted = yield* participations.conflictedUserIds({
            sessionId: yield* sessionIdOf({
              event: "closed-enrollment",
              title: "Late Resignation Demo 1",
            }),
            userIds: [
              tester,
              yield* userIdOf("e2e-age-unknown"),
              yield* userIdOf("e2e-privacy-revocation"),
            ],
          });

          const unscheduled = yield* participations.conflictedUserIds({
            sessionId: yield* sessionIdOf({
              event: "enroll-states",
              title: "Waiting List Only Demo",
            }),
            userIds: [tester],
          });

          expect(conflicted).toEqual([tester]);
          expect(unscheduled).toEqual([]);
        })
    );

    it.effect("lists the enrollment windows of an event", () =>
      Effect.gen(function* step10() {
        const configs = yield* EnrollmentConfigStore;

        const windows = yield* configs.listByEvent(
          yield* eventIdOf("early-access")
        );

        expect(
          windows.map((window) => [
            window.id,
            window.percentageSlots,
            window.limitToEndTime,
          ])
        ).toEqual([[4, 50, false]]);
      })
    );

    it.effect(
      "counts the one seeded bookmark and refuses a toggle from another sphere",
      () =>
        Effect.gen(function* step11() {
          const bookmarks = yield* BookmarkStore;
          const event = yield* eventIdOf("foreign-programme");
          const tester = yield* userIdOf("e2e-tester");

          const starred = yield* sessionIdOf({
            event: "foreign-programme",
            title: "Starred Dungeon Crawl",
          });

          const counts = yield* bookmarks.counts(event);

          const state = yield* bookmarks.sessionState({
            eventId: event,
            sessionId: starred,
            userId: tester,
          });

          const foreign = yield* bookmarks.toggle({
            sessionId: starred,
            sphereId: yield* sphereIdOf("localhost:8000"),
            userId: tester,
          });

          expect(counts).toEqual([{ count: 1, sessionId: starred }]);
          expect(state).toEqual({ bookmarked: true, count: 1 });
          expect(Option.isNone(foreign)).toBe(true);
        })
    );

    it.effect("reads a user by id and the sponsor of nobody", () =>
      Effect.gen(function* step12() {
        const users = yield* UserDirectory;
        const tester = yield* userIdOf("e2e-tester");
        const user = yield* users.readById(tester);
        const sponsors = yield* users.sponsorsOf([tester]);

        expect(user.id).toBe(tester);
        expect(sponsors).toEqual([]);
      })
    );
  });
});
