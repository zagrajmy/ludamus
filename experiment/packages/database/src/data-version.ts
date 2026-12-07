import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql/SqlClient";

import { decodeRows } from "./rows.js";

const VersionRow = Schema.Struct({
  changes: Schema.Number,
  version: Schema.Number,
});

export const readDataVersion = Effect.fn("Database.readDataVersion")(
  function* readDataVersion() {
    const sql = yield* SqlClient;

    const [row] = yield* sql`
      SELECT data_version AS version, total_changes() AS changes
      FROM pragma_data_version
    `.pipe(decodeRows("Database.readDataVersion", VersionRow));

    return row === undefined ? "" : `${row.version}:${row.changes}`;
  }
);
