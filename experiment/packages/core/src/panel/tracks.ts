import { Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql/SqlClient";

import type { Event } from "../event.js";
import {
  decoded,
  done,
  inEvent,
  invalid,
  notFound,
  operation,
  sqlNow,
} from "../op.js";
import type { Context, Input } from "../op.js";
import { uniqueSlug } from "../unique-slug.js";

const TrackRow = Schema.Struct({
  id: Schema.Int,
  isPublic: Schema.BooleanFromBit,
  name: Schema.String,
  slug: Schema.String,
});

const Named = Schema.Struct({ id: Schema.Int, name: Schema.String });

const Listed = Schema.Struct({
  isPublic: Schema.BooleanFromBit,
  managerNames: Schema.fromJsonString(Schema.Array(Schema.String)),
  name: Schema.String,
  slug: Schema.String,
  spaceNames: Schema.fromJsonString(Schema.Array(Schema.String)),
});

const IdRow = Schema.Struct({ id: Schema.Int });

export const listTracks = (event: Pick<Event, "id">) =>
  SqlClient.pipe(
    Effect.flatMap((sql) =>
      sql`SELECT t.name AS name, t.slug AS slug, t.is_public AS isPublic,
        (SELECT json_group_array(sp.name ORDER BY sp.name) FROM track_spaces ts
         JOIN space sp ON sp.id = ts.space_id WHERE ts.track_id = t.id) AS spaceNames,
        (SELECT json_group_array(u.name ORDER BY u.name) FROM track_managers tm
         JOIN user u ON u.id = tm.user_id WHERE tm.track_id = t.id) AS managerNames
        FROM track t WHERE t.event_id = ${event.id} ORDER BY t.name, t.id LIMIT 500`.pipe(
        decoded(Listed)
      )
    )
  );

export const trackChoices = (event: Event) =>
  Effect.gen(function* trackChoicesSteps() {
    const sql = yield* SqlClient;

    const spaces = yield* sql`SELECT id, name FROM space
      WHERE event_id = ${event.id} ORDER BY "order", name, id LIMIT 2000`.pipe(
      decoded(Named)
    );

    const managers = yield* sql`SELECT u.id AS id,
      CASE WHEN u.name = '' THEN u.username ELSE u.name END AS name
      FROM sphere_managers m JOIN user u ON u.id = m.user_id
      WHERE m.sphere_id = ${event.sphereId} AND m.role = 'manager'
      ORDER BY u.name, m.id LIMIT 500`.pipe(decoded(Named));

    return { managers, spaces };
  });

export const findTrack = (event: Event, slug: string) =>
  inEvent(TrackRow, "track", event, { slug });

export const assignments = (trackId: number) =>
  Effect.gen(function* assignmentsSteps() {
    const sql = yield* SqlClient;

    const spaces = yield* sql`SELECT space_id AS id FROM track_spaces
      WHERE track_id = ${trackId}`.pipe(decoded(IdRow));

    const managers = yield* sql`SELECT user_id AS id FROM track_managers
      WHERE track_id = ${trackId}`.pipe(decoded(IdRow));

    return {
      managerIds: managers.map((row) => row.id),
      spaceIds: spaces.map((row) => row.id),
    };
  });

const trackFields = {
  isPublic: {
    help: "Public tracks are shown to proposers in the submission wizard, and their sessions appear on the event schedule.",
    kind: "checkbox",
    label: "Public track",
  },
  managerIds: { kind: "checkboxes", label: "Managers" },
  name: {
    kind: "text",
    label: "Name",
    max: 255,
    placeholder: "e.g., RPG, Board Games, LARP",
    required: "Track name is required.",
    tooLong: "Track name is too long (max 255 characters).",
  },
  spaceIds: { kind: "checkboxes", label: "Spaces" },
} as const;

const foreign = (
  ids: readonly number[],
  allowed: readonly Readonly<{ id: number }>[]
) => ids.some((id) => !allowed.some((row) => row.id === id));

const listOf = (event: Event) => `/panel/event/${event.slug}/tracks/`;

const saveTrack = (
  input: Input<typeof trackFields>,
  { event }: Context,
  current: Option.Option<typeof TrackRow.Type>
) =>
  Effect.gen(function* saveTrackSteps() {
    const sql = yield* SqlClient;

    const except = current.pipe(
      Option.map((track) => track.id),
      Option.getOrElse(() => 0)
    );

    const clash = yield* sql`SELECT id FROM track WHERE event_id = ${event.id}
      AND LOWER(name) = LOWER(${input.name}) AND id != ${except}`.pipe(
      decoded(IdRow)
    );

    if (clash.length > 0) {
      return yield* invalid(
        "name",
        "A track with this name already exists in this event. Pick another name."
      );
    }

    const { managers, spaces } = yield* trackChoices(event);

    if (
      foreign(input.spaceIds, spaces) ||
      foreign(input.managerIds, managers)
    ) {
      return yield* invalid(
        "",
        "Choose spaces from this event and managers from this sphere."
      );
    }

    const slug =
      Option.isSome(current) && current.value.name === input.name
        ? current.value.slug
        : yield* uniqueSlug({
            exists: (candidate) =>
              sql`SELECT id FROM track WHERE event_id = ${event.id}
              AND slug = ${candidate} AND id != ${except}`.pipe(
                decoded(IdRow),
                Effect.map((rows) => rows.length > 0)
              ),
            fallback: "track",
            title: input.name,
          });

    const now = yield* sqlNow;

    const row = {
      is_public: input.isPublic ? 1 : 0,
      modification_time: now,
      name: input.name,
      slug,
    };

    const [saved] = Option.isSome(current)
      ? yield* sql`UPDATE track SET ${sql.update(row)}
          WHERE id = ${except} RETURNING id`.pipe(decoded(IdRow))
      : yield* sql`INSERT INTO track ${sql.insert({
          ...row,
          creation_time: now,
          event_id: event.id,
        })} RETURNING id`.pipe(decoded(IdRow));

    const id = saved?.id ?? except;

    yield* sql`DELETE FROM track_spaces WHERE track_id = ${id}`;
    yield* sql`DELETE FROM track_managers WHERE track_id = ${id}`;

    yield* Effect.forEach(
      input.spaceIds,
      (spaceId) =>
        sql`INSERT INTO track_spaces (track_id, space_id) VALUES (${id}, ${spaceId})`,
      { discard: true }
    );

    yield* Effect.forEach(
      input.managerIds,
      (userId) =>
        sql`INSERT INTO track_managers (track_id, user_id) VALUES (${id}, ${userId})`,
      { discard: true }
    );

    return yield* done(
      listOf(event),
      Option.isSome(current)
        ? "Track updated successfully."
        : "Track created successfully."
    );
  });

export const createTrack = operation({
  description:
    "Create a track in an event the viewer manages, with its spaces and sphere managers",
  fields: trackFields,
  name: "createTrack",
  run: (input, context) => saveTrack(input, context, Option.none()),
});

export const updateTrack = operation({
  annotations: { idempotent: true },
  description:
    "Rename a track of a managed event and reassign its spaces and managers",
  fields: { ...trackFields, trackSlug: { kind: "select" } },
  name: "updateTrack",
  run: (input, context) =>
    Effect.gen(function* updateTrackSteps() {
      const track = yield* findTrack(context.event, input.trackSlug);

      return Option.isNone(track)
        ? yield* notFound("Track not found.")
        : yield* saveTrack(input, context, track);
    }),
});

export const deleteTrack = operation({
  annotations: { destructive: true },
  description: "Delete a track of a managed event; its sessions stay",
  fields: { trackSlug: { kind: "select" } },
  name: "deleteTrack",
  run: ({ trackSlug }, { event }) =>
    Effect.gen(function* deleteTrackSteps() {
      const track = yield* findTrack(event, trackSlug);

      if (Option.isNone(track)) {
        return yield* notFound("Track not found.");
      }

      const sql = yield* SqlClient;
      const { id } = track.value;

      yield* sql`DELETE FROM session_tracks WHERE track_id = ${id}`;
      yield* sql`DELETE FROM track_spaces WHERE track_id = ${id}`;
      yield* sql`DELETE FROM track_managers WHERE track_id = ${id}`;
      yield* sql`DELETE FROM track WHERE id = ${id}`;

      return yield* done(listOf(event), "Track deleted.");
    }),
});
