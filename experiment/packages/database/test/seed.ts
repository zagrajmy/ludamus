import { DateTime, Duration, Effect, Result, Schema } from "effect";
import { SqlClient } from "effect/sql/SqlClient";

import { SqlDateTime } from "../src/rows.js";

const AnchorRow = Schema.Struct({ anchor: SqlDateTime });

export const seedNow = Effect.gen(function* seedNow() {
  const sql = yield* SqlClient;

  const rows = yield* sql`SELECT MAX(date_joined) AS anchor FROM user`.pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(AnchorRow)))
  );

  const anchor = rows[0]?.anchor ?? DateTime.makeUnsafe(0);

  return DateTime.addDuration(anchor, Duration.hours(1));
});

export const brand =
  <A>(schema: Schema.Codec<A, number>) =>
  (value: number): A =>
    Result.getOrThrow(Schema.decodeResult(schema)(value));

export const countRows = (
  table: "session" | "track" | "facilitator" | "session_participant" | "space"
) =>
  Effect.gen(function* countTable() {
    const sql = yield* SqlClient;

    const rows = yield* sql`SELECT COUNT(*) AS count FROM ${sql(table)}`.pipe(
      Effect.flatMap(
        Schema.decodeUnknownEffect(
          Schema.Array(Schema.Struct({ count: Schema.Int }))
        )
      )
    );

    return rows[0]?.count ?? -1;
  });

export const countSphereEvents = (sphereId: number) =>
  Effect.gen(function* countEvents() {
    const sql = yield* SqlClient;

    const rows =
      yield* sql`SELECT COUNT(*) AS count FROM event WHERE sphere_id = ${sphereId}`.pipe(
        Effect.flatMap(
          Schema.decodeUnknownEffect(
            Schema.Tuple([Schema.Struct({ count: Schema.Int })])
          )
        )
      );

    return rows[0].count;
  });

export const slugsStartingLast = (sphereId: number) =>
  Effect.gen(function* latestSlugs() {
    const sql = yield* SqlClient;

    const rows = yield* sql`SELECT slug FROM event
      WHERE sphere_id = ${sphereId}
        AND start_time = (SELECT MAX(start_time) FROM event
          WHERE sphere_id = ${sphereId} AND visibility = 'public')`.pipe(
      Effect.flatMap(
        Schema.decodeUnknownEffect(
          Schema.Array(Schema.Struct({ slug: Schema.String }))
        )
      )
    );

    return rows.map((row) => row.slug);
  });
