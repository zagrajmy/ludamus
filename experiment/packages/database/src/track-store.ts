import { EventId, Track, TrackStore, UserId } from "@zagrajmy/core";
import { Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql/SqlClient";

import { decodeInput, decodeRows, SqlBool, SqlDateTime } from "./rows.js";
import { ROW_BUDGET } from "./sql-fragments.js";

const TrackRow = Schema.Struct({
  ...Track.fields,
  creationTime: SqlDateTime,
  isPublic: SqlBool,
  modificationTime: SqlDateTime,
});

const TRACK_COLUMNS = `
  t.id AS id, t.event_id AS eventId, t.name AS name, t.slug AS slug,
  t.is_public AS isPublic, t.creation_time AS creationTime,
  t.modification_time AS modificationTime`;

const ManagerInput = Schema.Struct({
  eventId: Schema.NullOr(EventId),
  userId: UserId,
});

export const makeTrackStore = Effect.gen(function* makeTrackStore() {
  const sql = yield* SqlClient;
  const columns = sql.literal(TRACK_COLUMNS);

  const listWhere = (operation: string, where: ReturnType<typeof sql.and>) =>
    sql`SELECT ${columns} FROM track t WHERE ${where} ORDER BY t.name, t.id LIMIT ${ROW_BUDGET.eventTracks}`.pipe(
      decodeRows(operation, TrackRow)
    );

  const listByEvent = Effect.fn("TrackStore.listByEvent")(function* listByEvent(
    eventId: EventId
  ) {
    const valid = yield* decodeInput(
      "TrackStore.listByEvent",
      EventId
    )(eventId);

    return yield* listWhere(
      "TrackStore.listByEvent",
      sql.and([sql`t.event_id = ${valid}`])
    );
  });

  const listPublicByEvent = Effect.fn("TrackStore.listPublicByEvent")(
    function* listPublicByEvent(eventId: EventId) {
      const valid = yield* decodeInput(
        "TrackStore.listPublicByEvent",
        EventId
      )(eventId);

      return yield* listWhere(
        "TrackStore.listPublicByEvent",
        sql.and([sql`t.event_id = ${valid}`, sql`t.is_public = 1`])
      );
    }
  );

  const listByManager = Effect.fn("TrackStore.listByManager")(
    function* listByManager(options: typeof ManagerInput.Type) {
      const input = yield* decodeInput(
        "TrackStore.listByManager",
        ManagerInput
      )(options);

      return yield* listWhere(
        "TrackStore.listByManager",
        sql.and([
          sql`t.id IN (SELECT track_id FROM track_managers WHERE user_id = ${input.userId})`,
          input.eventId === null
            ? sql`1 = 1`
            : sql`t.event_id = ${input.eventId}`,
        ])
      );
    }
  );

  return TrackStore.of({
    listByEvent,
    listByManager,
    listPublicByEvent,
  });
});

export const TrackStoreLive = Layer.effect(TrackStore, makeTrackStore);
