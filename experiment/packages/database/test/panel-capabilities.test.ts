import { expect, layer } from "@effect/vitest";
import {
  CurrentSphere,
  CurrentViewer,
  StoreError,
  configLayer,
} from "@zagrajmy/core";
import type { Viewer } from "@zagrajmy/core";
import { EVENT_TIME_ZONE } from "@zagrajmy/core/availability";
import { INVALID_CHOICE } from "@zagrajmy/core/op";
import {
  CATEGORY_HAS_PROPOSALS,
  createCategoryHandler,
  deleteCategoryHandler,
  updateCategoryHandler,
} from "@zagrajmy/core/panel/categories";
import {
  END_BEFORE_START,
  SLUG_TAKEN,
  updateEventSettingsHandler,
} from "@zagrajmy/core/panel/event-settings";
import {
  deleteFacilitatorHandler,
  updateFacilitatorHandler,
} from "@zagrajmy/core/panel/facilitators";
import {
  acceptProposalHandler,
  bulkChangeProposalStatusHandler,
  changeProposalStatusHandler,
  saveProposalHandler,
} from "@zagrajmy/core/panel/proposals";
import {
  FormInvalid,
  PanelAccessDenied,
  formError,
} from "@zagrajmy/core/panel/schemas";
import {
  createTrack,
  deleteTrack,
  updateTrack,
} from "@zagrajmy/core/panel/tracks";
import {
  copySpaceToEvent,
  createSpace,
  deleteSpace,
  duplicateSpace,
  updateSpace,
} from "@zagrajmy/core/panel/venues";
import { wallClockOf } from "@zagrajmy/core/placement";
import { MediaStore } from "@zagrajmy/core/ports/media-store";
import { DateTime, Duration, Effect, Option, Predicate, Schema } from "effect";
import { SqlClient } from "effect/sql/SqlClient";

import {
  facilitatorIdOf,
  sessionIdOf,
  spaceIdOf,
  sphereIdOf,
  userIdOf,
} from "./seed-keys.js";
import { countRows } from "./seed.js";
import { DatabaseTest } from "./support/database-test.js";

const root = { domain: "localhost:8000", name: "Root Domain Sphere" };

const crew = { domain: "crew.localhost:8000", name: "Crew Sphere" };

const asViewer =
  (
    options: Readonly<{
      sphere: typeof root;
      username: Option.Option<string>;
    }>
  ) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.gen(function* provideViewer() {
      const sphereId = yield* sphereIdOf(options.sphere.domain);

      const viewerIds = yield* Effect.forEach(
        Option.toArray(options.username),
        userIdOf
      );

      const viewer = Option.fromIterable(viewerIds).pipe(
        Option.map((id): Viewer => ({ id, isSuperuser: false }))
      );

      return yield* effect.pipe(
        Effect.provideService(CurrentSphere, {
          ...options.sphere,
          id: sphereId,
        }),
        Effect.provideService(CurrentViewer, viewer),
        Effect.provide(
          configLayer({ DATABASE_PATH: "unused.sqlite3", SECRET_KEY: "unused" })
        )
      );
    });

const asRootManager = asViewer({
  sphere: root,
  username: Option.some("e2e-manager"),
});

const trackForm = Effect.gen(function* trackForm() {
  return {
    eventSlug: "thornwood-days",
    isPublic: true,
    managerIds: [],
    name: "Lantern Stories",
    spaceIds: [yield* spaceIdOf({ event: "thornwood-days", name: "Oak Room" })],
  };
});

const boardGameNight = sessionIdOf({
  event: "sunhaven-festival",
  title: "Board Game Night",
});

const soloShowcase = sessionIdOf({
  event: "accept-lab",
  title: "Solo Showcase",
});

const aliceMorgan = facilitatorIdOf({
  event: "sunhaven-festival",
  slug: "alice-morgan",
});

const harborSiege = sessionIdOf({
  event: "tidewater-moot",
  title: "Harbor Siege 1",
});

const HarborRow = Schema.Struct({
  categoryId: Schema.Int,
  description: Schema.String,
  facilitatorName: Schema.String,
  title: Schema.String,
});

const harborForm = (participantsLimit: string) =>
  Effect.gen(function* readHarborForm() {
    const sql = yield* SqlClient;
    const id = yield* harborSiege;

    const [row] = yield* sql`SELECT category_id AS categoryId, description,
      facilitator_name AS facilitatorName, title FROM session WHERE id = ${id}`.pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Schema.Tuple([HarborRow])))
    );

    return {
      categoryId: String(row.categoryId),
      contactEmail: "",
      coverImage: null,
      coverImageClear: false,
      description: row.description,
      duration: "",
      durationHours: "",
      durationMinutes: "",
      eventSlug: "tidewater-moot",
      facilitatorIds: [],
      facilitatorName: row.facilitatorName,
      minAge: "",
      participantsLimit,
      proposalId: id,
      timeSlotIds: [],
      title: row.title,
      trackIds: [],
    };
  });

const withoutUploads = Effect.provideService(
  MediaStore,
  MediaStore.of({
    save: () =>
      Effect.fail(
        new StoreError({
          operation: "MediaStore.save",
          reason: "these forms carry no cover image",
        })
      ),
  })
);

const harborSeats = Effect.gen(function* readHarborSeats() {
  const sql = yield* SqlClient;
  const id = yield* harborSiege;

  return yield* sql`SELECT user.username AS username, sp.status AS status
    FROM session_participant sp JOIN user ON user.id = sp.user_id
    WHERE sp.session_id = ${id} ORDER BY user.username`.pipe(
    Effect.flatMap(
      Schema.decodeUnknownEffect(
        Schema.Array(
          Schema.Struct({ status: Schema.String, username: Schema.String })
        )
      )
    )
  );
});

const scalar = (query: string) =>
  Effect.gen(function* readScalar() {
    const sql = yield* SqlClient;

    const rows = yield* sql
      .unsafe(query)
      .pipe(
        Effect.flatMap(
          Schema.decodeUnknownEffect(
            Schema.Array(Schema.Struct({ value: Schema.Unknown }))
          )
        )
      );

    return rows[0]?.value;
  });

const openingPlus = (options: Readonly<{ event: string; minutes: number }>) =>
  Effect.gen(function* readOpening() {
    const opening = yield* scalar(
      `SELECT start_time AS value FROM event WHERE slug = '${options.event}'`
    );

    return wallClockOf({
      instant: DateTime.addDuration(
        DateTime.makeUnsafe(`${String(opening).replace(" ", "T")}Z`),
        Duration.minutes(options.minutes)
      ),
      timeZone: EVENT_TIME_ZONE,
    });
  });

const settingsForm = {
  address: "",
  allowFacilitatorSessionEdit: "" as const,
  autoConfirmSessions: false,
  coverImage: null,
  coverImageClear: false,
  description: "",
  endTime: "2031-05-02T18:00",
  eventSlug: "thornwood-days",
  logo: null,
  logoClear: false,
  name: "Thornwood Renamed",
  parleyEnabled: "" as const,
  publication: "link_only",
  publicationTime: "",
  requireSessionSpace: "" as const,
  slug: "thornwood-days",
  startTime: "2031-05-02T09:00",
  useParticipantsLabel: false,
  useSessionCoverPlaceholders: false,
};

const eventName = (slug: string) =>
  scalar(`SELECT name AS value FROM event WHERE slug = '${slug}'`);

layer(DatabaseTest, { buildPerTest: true })(
  "panel capabilities scope every id",
  (it) => {
    it.effect(
      "a track write naming an event of another sphere is NotFound and writes nothing",
      () =>
        Effect.gen(function* foreignEvent() {
          const before = yield* countRows("track");

          const failure = yield* createTrack
            .handle({
              ...(yield* trackForm),
              eventSlug: "crew-open-night",
            })
            .pipe(asRootManager, Effect.flip);

          expect(failure._tag).toBe("NotFound");
          expect(yield* countRows("track")).toBe(before);
        })
    );

    it.effect("a manager of one sphere is refused the panel of another", () =>
      Effect.gen(function* otherSphere() {
        const failure = yield* createTrack
          .handle({
            ...(yield* trackForm),
            eventSlug: "crew-open-night",
          })
          .pipe(
            asViewer({ sphere: crew, username: Option.some("e2e-manager") }),
            Effect.flip
          );

        expect(failure).toEqual(
          new PanelAccessDenied({ reason: "no_panel_access" })
        );
      })
    );

    it.effect(
      "a signed-out caller is asked to sign in before anything is read",
      () =>
        Effect.gen(function* signedOut() {
          const failure = yield* createTrack
            .handle(yield* trackForm)
            .pipe(
              asViewer({ sphere: root, username: Option.none() }),
              Effect.flip
            );

          expect(failure).toEqual(new PanelAccessDenied({ reason: "sign_in" }));
        })
    );

    it.effect("a comms member reads the panel but cannot write it", () =>
      Effect.gen(function* readOnlyRole() {
        const sql = yield* SqlClient;
        const sphereId = yield* sphereIdOf(root.domain);
        const tester = yield* userIdOf("e2e-tester");

        yield* sql`INSERT INTO sphere_managers (sphere_id, user_id, role) VALUES (${sphereId}, ${tester}, 'comms')`;
        const before = yield* countRows("track");

        const failure = yield* createTrack
          .handle(yield* trackForm)
          .pipe(
            asViewer({ sphere: root, username: Option.some("e2e-tester") }),
            Effect.flip
          );

        expect(failure).toEqual(new PanelAccessDenied({ reason: "read_only" }));
        expect(yield* countRows("track")).toBe(before);
      })
    );

    it.effect(
      "a space of another event in the body is refused and no track is created",
      () =>
        Effect.gen(function* foreignSpace() {
          const foreignSpaceId = yield* scalar(
            `SELECT space.id AS value FROM space
              JOIN event ON event.id = space.event_id
              WHERE event.slug <> 'thornwood-days' LIMIT 1`
          );

          const before = yield* countRows("track");

          const failure = yield* createTrack
            .handle({
              ...(yield* trackForm),
              spaceIds: [Number(foreignSpaceId)],
            })
            .pipe(asRootManager, Effect.flip);

          expect(failure).toEqual(
            new FormInvalid({
              errors: [
                formError(
                  "",
                  "Choose spaces from this event and managers from this sphere."
                ),
              ],
            })
          );
          expect(yield* countRows("track")).toBe(before);
        })
    );

    it.effect(
      "a track of another event cannot be edited or deleted through this one",
      () =>
        Effect.gen(function* foreignTrack() {
          const update = yield* updateTrack
            .handle({
              ...(yield* trackForm),
              name: "Hijacked",
              trackSlug: "adventure",
            })
            .pipe(asRootManager, Effect.flip);

          const removal = yield* deleteTrack
            .handle({
              eventSlug: "thornwood-days",
              trackSlug: "adventure",
            })
            .pipe(asRootManager, Effect.flip);

          expect(update._tag).toBe("NotFound");
          expect(removal._tag).toBe("NotFound");
          expect(
            yield* scalar(
              "SELECT name AS value FROM track WHERE slug = 'adventure'"
            )
          ).toBe("Adventure");
        })
    );

    it.effect(
      "the same track name in another case is a duplicate, reported on the name field",
      () =>
        Effect.gen(function* duplicateName() {
          yield* createTrack.handle(yield* trackForm).pipe(asRootManager);

          const failure = yield* createTrack
            .handle({
              ...(yield* trackForm),
              name: "LANTERN STORIES",
            })
            .pipe(asRootManager, Effect.flip);

          expect(failure).toEqual(
            new FormInvalid({
              errors: [
                formError(
                  "name",
                  "A track with this name already exists in this event. Pick another name."
                ),
              ],
            })
          );
        })
    );

    it.effect(
      "a proposal of another event is NotFound and keeps its status",
      () =>
        Effect.gen(function* foreignProposal() {
          const proposalId = yield* boardGameNight;

          const failure = yield* changeProposalStatusHandler({
            eventSlug: "autumn-open",
            proposalId,
            status: "rejected",
          }).pipe(asRootManager, Effect.flip);

          expect(failure._tag).toBe("NotFound");
          expect(
            yield* scalar(
              `SELECT status AS value FROM session WHERE id = ${proposalId}`
            )
          ).toBe("accepted");
        })
    );

    it.effect(
      "a bulk change counts what it skipped, and an id of another event changes nothing",
      () =>
        Effect.gen(function* bulk() {
          const scheduled = yield* boardGameNight;
          const foreign = yield* soloShowcase;

          const outcome = yield* bulkChangeProposalStatusHandler({
            eventSlug: "sunhaven-festival",
            proposalIds: [scheduled, foreign, scheduled, 999_999],
            status: "rejected",
          }).pipe(asRootManager);

          expect(outcome).toStrictEqual({
            applied: 0,
            missing: 2,
            scheduled: 1,
          });
          expect(
            yield* scalar(
              `SELECT status AS value FROM session WHERE id = ${scheduled}`
            )
          ).toBe("accepted");
          expect(
            yield* scalar(
              `SELECT status AS value FROM session WHERE id = ${foreign}`
            )
          ).not.toBe("rejected");
        })
    );

    it.effect("a bulk change moves every pending proposal it names", () =>
      Effect.gen(function* bulkApplied() {
        const first = yield* sessionIdOf({
          event: "quillmark-con",
          title: "Ashen Choir",
        });

        const second = yield* sessionIdOf({
          event: "quillmark-con",
          title: "Clockwork Duel",
        });

        const outcome = yield* bulkChangeProposalStatusHandler({
          eventSlug: "quillmark-con",
          proposalIds: [first, second],
          status: "rejected",
        }).pipe(asRootManager);

        expect(outcome).toStrictEqual({ applied: 2, missing: 0, scheduled: 0 });
        expect(
          yield* scalar(
            `SELECT COUNT(*) AS value FROM session WHERE id IN (${first}, ${second}) AND status = 'rejected'`
          )
        ).toBe(2);
      })
    );

    it.effect("a scheduled proposal can only stay accepted", () =>
      Effect.gen(function* scheduled() {
        const proposalId = yield* boardGameNight;

        const failure = yield* changeProposalStatusHandler({
          eventSlug: "sunhaven-festival",
          proposalId,
          status: "rejected",
        }).pipe(asRootManager, Effect.flip);

        expect(failure._tag).toBe("ProposalScheduled");
        expect(
          yield* scalar(
            `SELECT status AS value FROM session WHERE id = ${proposalId}`
          )
        ).toBe("accepted");
      })
    );

    it.effect(
      "a facilitator named on sessions is not deleted, and the refusal carries the counts",
      () =>
        Effect.gen(function* namedOnSessions() {
          const alice = yield* aliceMorgan;

          const failure = yield* deleteFacilitatorHandler({
            eventSlug: "sunhaven-festival",
            facilitatorSlug: "alice-morgan",
          }).pipe(asRootManager, Effect.flip);

          expect(failure._tag).toBe("FacilitatorHasSessions");
          expect(
            yield* scalar(
              `SELECT deleted_at AS value FROM facilitator WHERE id = ${alice}`
            )
          ).toBeNull();
        })
    );

    it.effect(
      "an accreditation outside the choices is a field error and the facilitator keeps its own",
      () =>
        Effect.gen(function* badAccreditation() {
          const alice = yield* aliceMorgan;

          const before = yield* scalar(
            `SELECT accreditation_type AS value FROM facilitator WHERE id = ${alice}`
          );

          const failure = yield* updateFacilitatorHandler({
            accreditationType: "vip",
            eventSlug: "sunhaven-festival",
            facilitatorSlug: "alice-morgan",
            internalComment: "",
            isCollective: false,
          }).pipe(asRootManager, Effect.flip);

          expect(
            Predicate.isTagged(failure, "FormInvalid")
              ? failure.errors.map((entry) => entry.field)
              : []
          ).toEqual(["accreditation_type"]);
          expect(
            yield* scalar(
              `SELECT accreditation_type AS value FROM facilitator WHERE id = ${alice}`
            )
          ).toBe(before);
        })
    );

    it.effect("accepting into a space of another event places nothing", () =>
      Effect.gen(function* foreignSpace() {
        const proposalId = yield* soloShowcase;

        const failure = yield* acceptProposalHandler({
          eventSlug: "accept-lab",
          proposalId,
          spaceId: yield* spaceIdOf({ event: "slot-con", name: "Block Room" }),
          startTime: yield* openingPlus({ event: "accept-lab", minutes: 60 }),
        }).pipe(asRootManager, Effect.flip);

        expect(failure._tag).toBe("NotFound");
        expect(
          yield* scalar(
            `SELECT COUNT(*) AS value FROM agenda_item WHERE session_id = ${proposalId}`
          )
        ).toBe(0);
        expect(
          yield* scalar(
            `SELECT status AS value FROM session WHERE id = ${proposalId}`
          )
        ).toBe("pending");
      })
    );

    it.effect(
      "accepting a proposal named under another event's slug places nothing",
      () =>
        Effect.gen(function* foreignProposal() {
          const proposalId = yield* sessionIdOf({
            event: "accept-crowded",
            title: "Crowded Pitch",
          });

          const failure = yield* acceptProposalHandler({
            eventSlug: "accept-lab",
            proposalId,
            spaceId: yield* spaceIdOf({
              event: "accept-lab",
              name: "The Only Room",
            }),
            startTime: yield* openingPlus({ event: "accept-lab", minutes: 60 }),
          }).pipe(asRootManager, Effect.flip);

          expect(failure._tag).toBe("NotFound");
          expect(
            yield* scalar(
              `SELECT COUNT(*) AS value FROM agenda_item WHERE session_id = ${proposalId}`
            )
          ).toBe(0);
          expect(
            yield* scalar(
              `SELECT COUNT(*) AS value FROM schedule_change_log WHERE session_id = ${proposalId}`
            )
          ).toBe(0);
        })
    );

    it.effect(
      "an event that asks for a space refuses a placement without one, and one that does not takes it",
      () =>
        Effect.gen(function* roomless() {
          const needsRoom = yield* soloShowcase;

          const refused = yield* acceptProposalHandler({
            eventSlug: "accept-lab",
            proposalId: needsRoom,
            spaceId: null,
            startTime: yield* openingPlus({ event: "accept-lab", minutes: 60 }),
          }).pipe(asRootManager, Effect.flip);

          expect(refused._tag).toBe("NotFound");

          const talk = yield* sessionIdOf({
            event: "roomless-meetup",
            title: "Roomless Talk",
          });

          yield* acceptProposalHandler({
            eventSlug: "roomless-meetup",
            proposalId: talk,
            spaceId: null,
            startTime: yield* openingPlus({
              event: "roomless-meetup",
              minutes: 60,
            }),
          }).pipe(asRootManager);

          expect(
            yield* scalar(
              `SELECT space_id AS value FROM agenda_item WHERE session_id = ${talk}`
            )
          ).toBeNull();
        })
    );

    it.effect(
      "acceptance books the time asked for, logs it, tells the proposer, and books a second proposal into the same room and time",
      () =>
        Effect.gen(function* acceptTwice() {
          const first = yield* soloShowcase;

          const second = yield* sessionIdOf({
            event: "accept-lab",
            title: "Solo Encore",
          });

          const tester = yield* userIdOf("e2e-tester");

          yield* (yield* SqlClient)
            .unsafe(
              "UPDATE user SET language = 'pl' WHERE username = 'e2e-polish-proposer'"
            )
            .pipe(Effect.orDie);

          const spaceId = yield* spaceIdOf({
            event: "accept-lab",
            name: "The Only Room",
          });

          yield* acceptProposalHandler({
            eventSlug: "accept-lab",
            proposalId: first,
            spaceId,
            startTime: yield* openingPlus({ event: "accept-lab", minutes: 90 }),
          }).pipe(asRootManager);

          yield* acceptProposalHandler({
            eventSlug: "accept-lab",
            proposalId: second,
            spaceId,
            startTime: yield* openingPlus({ event: "accept-lab", minutes: 90 }),
          }).pipe(asRootManager);

          expect(
            yield* scalar(
              `SELECT status AS value FROM session WHERE id = ${first}`
            )
          ).toBe("accepted");
          expect(
            yield* scalar(
              `SELECT agenda_item.start_time = datetime(event.start_time, '+90 minutes') AS value FROM agenda_item JOIN event ON event.slug = 'accept-lab' WHERE agenda_item.session_id = ${first}`
            )
          ).toBe(1);
          expect(
            yield* scalar(
              `SELECT COUNT(*) AS value FROM schedule_change_log WHERE session_id = ${first} AND action = 'assign'`
            )
          ).toBe(1);
          expect(
            yield* scalar(
              `SELECT title AS value FROM notification WHERE kind = 'proposal_accepted' AND recipient_id = ${tester} AND json_extract(payload, '$.session_id') = ${first}`
            )
          ).toBe("Accepted: Solo Showcase");
          expect(
            yield* scalar(
              `SELECT body AS value FROM notification JOIN session ON session.id = ${second} WHERE kind = 'proposal_accepted' AND recipient_id = session.presenter_id AND json_extract(payload, '$.session_id') = ${second}`
            )
          ).toBe(
            "Twoje zgłoszenie na Solo Room Convention zostało zaakceptowane i dodane do programu."
          );
          expect(
            yield* scalar(
              `SELECT COUNT(*) AS value FROM agenda_item WHERE session_id = ${second}`
            )
          ).toBe(1);
        })
    );

    it.effect(
      "raising a full session's limit by one seats the first waiter and only her",
      () =>
        Effect.gen(function* raiseLimit() {
          yield* saveProposalHandler(yield* harborForm("2")).pipe(
            withoutUploads,
            asRootManager
          );

          expect(yield* harborSeats).toEqual([
            { status: "confirmed", username: "e2e-tide-first" },
            { status: "confirmed", username: "e2e-tide-holder" },
            { status: "waiting", username: "e2e-tide-second" },
          ]);
        })
    );

    it.effect("saving a session without raising its limit seats nobody", () =>
      Effect.gen(function* keepLimit() {
        const before = yield* harborSeats;

        yield* saveProposalHandler(yield* harborForm("1")).pipe(
          withoutUploads,
          asRootManager
        );

        expect(yield* harborSeats).toEqual(before);
      })
    );

    it.effect(
      "accepting an accepted session again moves it, links the log entries, and widens the event to fit",
      () =>
        Effect.gen(function* replace() {
          const first = yield* soloShowcase;

          const spaceId = yield* spaceIdOf({
            event: "accept-lab",
            name: "The Only Room",
          });

          yield* acceptProposalHandler({
            eventSlug: "accept-lab",
            proposalId: first,
            spaceId,
            startTime: yield* openingPlus({ event: "accept-lab", minutes: 90 }),
          }).pipe(asRootManager);

          yield* acceptProposalHandler({
            eventSlug: "accept-lab",
            proposalId: first,
            spaceId,
            startTime: "2031-01-01T10:00",
          }).pipe(asRootManager);

          expect(
            yield* scalar(
              `SELECT COUNT(*) AS value FROM agenda_item WHERE session_id = ${first}`
            )
          ).toBe(1);
          expect(
            yield* scalar(
              `SELECT start_time AS value FROM agenda_item WHERE session_id = ${first}`
            )
          ).toBe("2031-01-01 09:00:00");
          expect(
            yield* scalar(
              `SELECT COUNT(*) AS value FROM schedule_change_log WHERE session_id = ${first} AND action = 'unassign'`
            )
          ).toBe(1);
          expect(
            yield* scalar(
              `SELECT COUNT(*) AS value FROM schedule_change_log WHERE session_id = ${first} AND action = 'assign' AND moved_from_id IS NOT NULL`
            )
          ).toBe(1);
          expect(
            yield* scalar(
              `SELECT end_time >= '2031-01-01 09:00:00' AS value FROM event WHERE slug = 'accept-lab'`
            )
          ).toBe(1);
        })
    );

    it.effect(
      "event settings naming an event of another sphere are NotFound and change nothing",
      () =>
        Effect.gen(function* foreignSettings() {
          const failure = yield* updateEventSettingsHandler({
            ...settingsForm,
            eventSlug: "crew-open-night",
            slug: "crew-open-night",
          }).pipe(withoutUploads, asRootManager, Effect.flip);

          expect(failure._tag).toBe("NotFound");
          expect(yield* eventName("crew-open-night")).not.toBe(
            settingsForm.name
          );
        })
    );

    it.effect(
      "event settings taking another event's slug are refused on the slug field",
      () =>
        Effect.gen(function* takenSlug() {
          const before = yield* eventName("thornwood-days");

          const failure = yield* updateEventSettingsHandler({
            ...settingsForm,
            slug: "frostfire-con",
          }).pipe(withoutUploads, asRootManager, Effect.flip);

          expect(failure).toStrictEqual(
            new FormInvalid({ errors: [formError("slug", SLUG_TAKEN)] })
          );
          expect(yield* eventName("thornwood-days")).toBe(before);
        })
    );

    it.effect(
      "event settings ending before they start are refused on the end time",
      () =>
        Effect.gen(function* backwards() {
          const failure = yield* updateEventSettingsHandler({
            ...settingsForm,
            endTime: settingsForm.startTime,
          }).pipe(withoutUploads, asRootManager, Effect.flip);

          expect(failure).toStrictEqual(
            new FormInvalid({
              errors: [formError("end_time", END_BEFORE_START)],
            })
          );
        })
    );

    it.effect("event settings rename an event of the sphere", () =>
      Effect.gen(function* rename() {
        const saved = yield* updateEventSettingsHandler(settingsForm).pipe(
          withoutUploads,
          asRootManager
        );

        expect(saved).toStrictEqual({ slug: "thornwood-days" });
        expect(yield* eventName("thornwood-days")).toBe(settingsForm.name);
      })
    );
    it.effect(
      "a space of another event cannot be edited, deleted, duplicated or nested into",
      () =>
        Effect.gen(function* foreignSpaceWrites() {
          const foreignSpaceId = Number(
            yield* scalar(
              `SELECT space.id AS value FROM space
                JOIN event ON event.id = space.event_id
                WHERE event.slug <> 'thornwood-days' LIMIT 1`
            )
          );

          const nameBefore = yield* scalar(
            `SELECT name AS value FROM space WHERE id = ${foreignSpaceId}`
          );

          const before = yield* countRows("space");
          const fields = { capacity: "", description: "", location: "" };

          const failures = yield* Effect.all([
            updateSpace
              .handle({
                ...fields,
                eventSlug: "thornwood-days",
                name: "Hijacked",
                parent: "",
                spaceId: foreignSpaceId,
              })
              .pipe(asRootManager, Effect.flip),
            deleteSpace
              .handle({
                eventSlug: "thornwood-days",
                spaceId: foreignSpaceId,
              })
              .pipe(asRootManager, Effect.flip),
            duplicateSpace
              .handle({
                eventSlug: "thornwood-days",
                spaceId: foreignSpaceId,
              })
              .pipe(asRootManager, Effect.flip),
            createSpace
              .handle({
                ...fields,
                eventSlug: "thornwood-days",
                name: "Nested Intruder",
                parentId: foreignSpaceId,
              })
              .pipe(asRootManager, Effect.flip),
          ]);

          expect(failures.map((failure) => failure._tag)).toEqual([
            "NotFound",
            "NotFound",
            "NotFound",
            "NotFound",
          ]);
          expect(yield* countRows("space")).toBe(before);
          expect(
            yield* scalar(
              `SELECT name AS value FROM space WHERE id = ${foreignSpaceId}`
            )
          ).toBe(nameBefore);
        })
    );

    it.effect("a space cannot be copied to an event of another sphere", () =>
      Effect.gen(function* foreignTarget() {
        const oakRoom = yield* spaceIdOf({
          event: "thornwood-days",
          name: "Oak Room",
        });

        const crewEvent = Number(
          yield* scalar(
            "SELECT id AS value FROM event WHERE slug = 'crew-open-night'"
          )
        );

        const before = yield* countRows("space");

        const failure = yield* copySpaceToEvent
          .handle({
            eventSlug: "thornwood-days",
            spaceId: oakRoom,
            targetEventId: crewEvent,
          })
          .pipe(asRootManager, Effect.flip);

        expect(failure).toEqual(
          new FormInvalid({
            errors: [
              formError("targetEventId", INVALID_CHOICE, { value: crewEvent }),
            ],
          })
        );
        expect(yield* countRows("space")).toBe(before);
      })
    );

    it.effect(
      "a category is created with a slug from its name, saved and deleted",
      () =>
        Effect.gen(function* categoryRoundTrip() {
          const created = yield* createCategoryHandler({
            eventSlug: "thornwood-days",
            name: "RPG Sessions",
          }).pipe(asRootManager);

          expect(created.slug).toBe("rpg-sessions");

          yield* updateCategoryHandler({
            asksAvailability: true,
            categorySlug: created.slug,
            description: "Bring dice",
            endTime: "",
            eventSlug: "thornwood-days",
            maxParticipantsLimit: "6",
            minParticipantsLimit: "2",
            name: "Story Games",
            startTime: "",
          }).pipe(asRootManager);

          expect(
            yield* scalar(
              "SELECT name || '/' || min_participants_limit || '/' || max_participants_limit || '/' || asks_availability AS value FROM proposal_category WHERE slug = 'rpg-sessions'"
            )
          ).toBe("Story Games/2/6/1");

          const refused = yield* updateCategoryHandler({
            asksAvailability: false,
            categorySlug: created.slug,
            description: "",
            endTime: "",
            eventSlug: "thornwood-days",
            maxParticipantsLimit: "2",
            minParticipantsLimit: "6",
            name: "Story Games",
            startTime: "",
          }).pipe(asRootManager, Effect.flip);

          expect(refused).toEqual(
            new FormInvalid({
              errors: [
                formError(
                  "",
                  "Minimum participants limit cannot exceed maximum."
                ),
              ],
            })
          );

          yield* deleteCategoryHandler({
            categorySlug: created.slug,
            eventSlug: "thornwood-days",
          }).pipe(asRootManager);

          expect(
            yield* scalar(
              "SELECT COUNT(*) AS value FROM proposal_category WHERE slug = 'rpg-sessions'"
            )
          ).toBe(0);
        })
    );

    it.effect(
      "a category with proposals, or one named through another event, is not deleted",
      () =>
        Effect.gen(function* categoryRefusals() {
          const before = yield* scalar(
            "SELECT COUNT(*) AS value FROM proposal_category"
          );

          const withProposals = yield* deleteCategoryHandler({
            categorySlug: "rpg",
            eventSlug: "sunhaven-festival",
          }).pipe(asRootManager, Effect.flip);

          const throughOtherEvent = yield* deleteCategoryHandler({
            categorySlug: "rpg",
            eventSlug: "thornwood-days",
          }).pipe(asRootManager, Effect.flip);

          expect(withProposals).toEqual(
            new FormInvalid({
              errors: [formError("", CATEGORY_HAS_PROPOSALS)],
            })
          );
          expect(throughOtherEvent._tag).toBe("NotFound");
          expect(
            yield* scalar("SELECT COUNT(*) AS value FROM proposal_category")
          ).toBe(before);
        })
    );

    it.effect("a space cannot be copied into its own event", () =>
      Effect.gen(function* selfTarget() {
        const oakRoom = yield* spaceIdOf({
          event: "thornwood-days",
          name: "Oak Room",
        });

        const ownEvent = Number(
          yield* scalar(
            "SELECT id AS value FROM event WHERE slug = 'thornwood-days'"
          )
        );

        const before = yield* countRows("space");

        const failure = yield* copySpaceToEvent
          .handle({
            eventSlug: "thornwood-days",
            spaceId: oakRoom,
            targetEventId: ownEvent,
          })
          .pipe(asRootManager, Effect.flip);

        expect(failure).toEqual(
          new FormInvalid({
            errors: [
              formError("targetEventId", INVALID_CHOICE, { value: ownEvent }),
            ],
          })
        );
        expect(yield* countRows("space")).toBe(before);
      })
    );

    it.effect(
      "a space holding a scheduled session refuses deletion and keeps its subtree",
      () =>
        Effect.gen(function* bookedSpace() {
          const booked = Number(
            yield* scalar(
              `SELECT space.id AS value FROM space
                JOIN event ON event.id = space.event_id
                JOIN agenda_item ON agenda_item.space_id = space.id
                WHERE event.slug = 'sunhaven-festival' LIMIT 1`
            )
          );

          const before = yield* countRows("space");

          const failure = yield* deleteSpace
            .handle({
              eventSlug: "sunhaven-festival",
              spaceId: booked,
            })
            .pipe(asRootManager, Effect.flip);

          expect(failure).toEqual(
            new FormInvalid({
              errors: [
                formError("", "Cannot delete a space with scheduled sessions."),
              ],
            })
          );
          expect(yield* countRows("space")).toBe(before);
        })
    );
  }
);
