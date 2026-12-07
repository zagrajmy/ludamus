import {
  EventId,
  Space,
  SpaceDraft,
  SpaceId,
  SpaceStore,
  StoreError,
} from "@zagrajmy/core";
import type { Location } from "@zagrajmy/core";
import { DateTime, Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql/SqlClient";

import {
  decodeInput,
  decodeOne,
  decodeRows,
  SqlDateTime,
  storeFailure,
  toSqlDateTime,
} from "./rows.js";
import { LocationRow } from "./shared-rows.js";
import { ROW_BUDGET } from "./sql-fragments.js";

const SpaceRow = Schema.Struct({
  ...Space.fields,
  creationTime: SqlDateTime,
  modificationTime: SqlDateTime,
});

const SPACE_COLUMNS = `
  sp.id AS id, sp.event_id AS eventId, sp.parent_id AS parentId, sp.name AS name,
  sp.slug AS slug, sp.capacity AS capacity, sp.description AS description,
  sp.location AS location, sp."order" AS "order", sp.programme_order AS programmeOrder,
  sp.creation_time AS creationTime, sp.modification_time AS modificationTime`;

const LocatedRow = Schema.Struct({ ...LocationRow.fields, leafId: SpaceId });

const ScopeInput = Schema.Struct({ eventId: EventId, id: SpaceId });

const IdRow = Schema.Struct({ id: SpaceId });

const TrackNameRow = Schema.Struct({ name: Schema.String, spaceId: SpaceId });

const ExistsRow = Schema.Struct({ taken: Schema.Int });

const SlugInput = Schema.Struct({
  eventId: EventId,
  excludeId: Schema.NullOr(SpaceId),
  parentId: Schema.NullOr(SpaceId),
  slug: Schema.String,
});

const UpdateInput = Schema.Struct({ draft: SpaceDraft, id: SpaceId });

const ReorderInput = Schema.Struct({
  eventId: EventId,
  ids: Schema.Array(SpaceId),
  parentId: Schema.NullOr(SpaceId),
});

export const locationsQuery = (sql: SqlClient, eventId: EventId) => sql`
  WITH RECURSIVE chain(leafId, id, parentId, name, ord, depth) AS (
    SELECT id, id, parent_id, name, "order", 0 FROM space WHERE event_id = ${eventId}
    UNION ALL
    SELECT chain.leafId, p.id, p.parent_id, p.name, p."order", chain.depth + 1
    FROM chain JOIN space p ON p.id = chain.parentId
    WHERE p.event_id = ${eventId} AND chain.depth < 7
  )
  SELECT leaf.id AS leafId, leaf.id AS spaceId, COALESCE(leaf.parent_id, 0) AS parentId,
    leaf.name AS spaceName, COALESCE(parent.name, '') AS parentName,
    leaf.programme_order AS programmeOrder,
    (SELECT group_concat(chain.name, ' > ' ORDER BY chain.depth DESC)
     FROM chain WHERE chain.leafId = leaf.id) AS path,
    (SELECT json_group_array(json_object('id', chain.id, 'name', chain.name, 'order', chain.ord)
       ORDER BY chain.depth DESC)
     FROM chain WHERE chain.leafId = leaf.id) AS sortPath
  FROM space leaf LEFT JOIN space parent ON parent.id = leaf.parent_id AND parent.event_id = leaf.event_id
  WHERE leaf.event_id = ${eventId}
  ORDER BY leaf.id
  LIMIT ${ROW_BUDGET.eventSpaces}`;

export const makeSpaceStore = Effect.gen(function* makeSpaceStore() {
  const sql = yield* SqlClient;
  const columns = sql.literal(SPACE_COLUMNS);

  const listByEvent = Effect.fn("SpaceStore.listByEvent")(function* listByEvent(
    eventId: EventId
  ) {
    const valid = yield* decodeInput(
      "SpaceStore.listByEvent",
      EventId
    )(eventId);

    return yield* sql`
      SELECT ${columns} FROM space sp WHERE sp.event_id = ${valid}
      ORDER BY sp."order", sp.name, sp.id LIMIT ${ROW_BUDGET.eventSpaces}
    `.pipe(decodeRows("SpaceStore.listByEvent", SpaceRow));
  });

  const readInEvent = Effect.fn("SpaceStore.readInEvent")(function* readInEvent(
    scope: typeof ScopeInput.Type
  ) {
    const input = yield* decodeInput(
      "SpaceStore.readInEvent",
      ScopeInput
    )(scope);

    return yield* sql`
      SELECT ${columns} FROM space sp WHERE sp.id = ${input.id} AND sp.event_id = ${input.eventId}
    `.pipe(
      decodeOne({
        entity: "Space",
        key: String(input.id),
        operation: "SpaceStore.readInEvent",
        row: SpaceRow,
      })
    );
  });

  const locationsByEvent = Effect.fn("SpaceStore.locationsByEvent")(
    function* locationsByEvent(eventId: EventId) {
      const valid = yield* decodeInput(
        "SpaceStore.locationsByEvent",
        EventId
      )(eventId);

      const rows = yield* locationsQuery(sql, valid).pipe(
        decodeRows("SpaceStore.locationsByEvent", LocatedRow)
      );

      return new Map<SpaceId, Location>(
        rows.map(({ leafId, ...location }) => [leafId, location])
      );
    }
  );

  const idsWithSessions = Effect.fn("SpaceStore.idsWithSessions")(
    function* idsWithSessions(eventId: EventId) {
      const valid = yield* decodeInput(
        "SpaceStore.idsWithSessions",
        EventId
      )(eventId);

      const rows = yield* sql`
        SELECT DISTINCT ai.space_id AS id FROM agenda_item ai
        JOIN space sp ON sp.id = ai.space_id
        WHERE sp.event_id = ${valid}
        LIMIT ${ROW_BUDGET.eventSpaces}
      `.pipe(decodeRows("SpaceStore.idsWithSessions", IdRow));

      return rows.map((row) => row.id);
    }
  );

  const trackNamesByEvent = Effect.fn("SpaceStore.trackNamesByEvent")(
    function* trackNamesByEvent(eventId: EventId) {
      const valid = yield* decodeInput(
        "SpaceStore.trackNamesByEvent",
        EventId
      )(eventId);

      return yield* sql`
        SELECT ts.space_id AS spaceId, t.name AS name FROM track_spaces ts
        JOIN track t ON t.id = ts.track_id
        JOIN space sp ON sp.id = ts.space_id
        WHERE sp.event_id = ${valid}
        ORDER BY t.name
        LIMIT ${ROW_BUDGET.eventSpaces}
      `.pipe(decodeRows("SpaceStore.trackNamesByEvent", TrackNameRow));
    }
  );

  const slugExists = Effect.fn("SpaceStore.slugExists")(function* slugExists(
    options: typeof SlugInput.Type
  ) {
    const input = yield* decodeInput(
      "SpaceStore.slugExists",
      SlugInput
    )(options);

    const parent =
      input.parentId === null
        ? sql`parent_id IS NULL`
        : sql`parent_id = ${input.parentId}`;

    const rows = yield* sql`
      SELECT COUNT(*) AS taken FROM space
      WHERE event_id = ${input.eventId} AND ${parent} AND slug = ${input.slug}
        AND id != ${input.excludeId ?? 0}
    `.pipe(decodeRows("SpaceStore.slugExists", ExistsRow));

    return (rows[0]?.taken ?? 0) > 0;
  });

  const insert = Effect.fn("SpaceStore.insert")(function* insert(
    draft: SpaceDraft
  ) {
    const valid = yield* decodeInput("SpaceStore.insert", SpaceDraft)(draft);
    const now = toSqlDateTime(yield* DateTime.now);

    const rows = yield* sql`
      INSERT INTO space (event_id, parent_id, name, slug, capacity, description,
        location, "order", programme_order, creation_time, modification_time)
      VALUES (${valid.eventId}, ${valid.parentId}, ${valid.name}, ${valid.slug},
        ${valid.capacity}, ${valid.description}, ${valid.location}, ${valid.order},
        ${valid.programmeOrder}, ${now}, ${now})
      RETURNING id
    `.pipe(decodeRows("SpaceStore.insert", IdRow));

    const [inserted] = rows;

    if (inserted === undefined) {
      return yield* new StoreError({
        operation: "SpaceStore.insert",
        reason: "insert returned no id",
      });
    }

    return inserted.id;
  });

  const update = Effect.fn("SpaceStore.update")(function* update(
    options: typeof UpdateInput.Type
  ) {
    const { draft, id } = yield* decodeInput(
      "SpaceStore.update",
      UpdateInput
    )(options);

    const now = toSqlDateTime(yield* DateTime.now);

    yield* sql`
      UPDATE space SET parent_id = ${draft.parentId}, name = ${draft.name},
        slug = ${draft.slug}, capacity = ${draft.capacity},
        description = ${draft.description}, location = ${draft.location},
        "order" = ${draft.order}, modification_time = ${now}
      WHERE id = ${id} AND event_id = ${draft.eventId}
    `.pipe(storeFailure("SpaceStore.update"));
  });

  const deleteMany = Effect.fn("SpaceStore.deleteMany")(function* deleteMany(
    ids: readonly SpaceId[]
  ) {
    const valid = yield* decodeInput(
      "SpaceStore.deleteMany",
      Schema.Array(SpaceId)
    )(ids);

    if (valid.length === 0) {
      return;
    }

    yield* Effect.all([
      sql`DELETE FROM track_spaces WHERE ${sql.in("space_id", valid)}`,
      sql`DELETE FROM event_map_spaces WHERE ${sql.in("space_id", valid)}`,
      sql`UPDATE schedule_change_log SET old_space_id = NULL WHERE ${sql.in("old_space_id", valid)}`,
      sql`UPDATE schedule_change_log SET new_space_id = NULL WHERE ${sql.in("new_space_id", valid)}`,
      sql`DELETE FROM space WHERE ${sql.in("id", valid)}`,
    ]).pipe(storeFailure("SpaceStore.deleteMany"));
  });

  const reorder = Effect.fn("SpaceStore.reorder")(function* reorder(
    options: typeof ReorderInput.Type
  ) {
    const input = yield* decodeInput(
      "SpaceStore.reorder",
      ReorderInput
    )(options);

    const parent =
      input.parentId === null
        ? sql`parent_id IS NULL`
        : sql`parent_id = ${input.parentId}`;

    const now = toSqlDateTime(yield* DateTime.now);

    yield* Effect.forEach(
      input.ids,
      (id, order) => sql`
        UPDATE space SET "order" = ${order}, modification_time = ${now}
        WHERE id = ${id} AND event_id = ${input.eventId} AND ${parent} AND "order" != ${order}
      `,
      { discard: true }
    ).pipe(storeFailure("SpaceStore.reorder"));
  });

  return SpaceStore.of({
    deleteMany,
    idsWithSessions,
    insert,
    listByEvent,
    locationsByEvent,
    readInEvent,
    reorder,
    slugExists,
    trackNamesByEvent,
    update,
  });
});

export const SpaceStoreLive = Layer.effect(SpaceStore, makeSpaceStore);
