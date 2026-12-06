import { fileURLToPath } from "node:url";

import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, FileSystem, Layer, Path } from "effect";

import { StoresLive } from "./stores.js";

export const SEEDED_DATABASE_PATH = fileURLToPath(
  new URL("../../../../dev.e2e.sqlite3", import.meta.url)
);

const snapshot = Effect.fn("DatabaseTest.snapshot")(function* snapshot(
  source: string
) {
  const files = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const directory = yield* files.makeTempDirectoryScoped({
    prefix: "zagrajmy-db-",
  });

  const target = path.join(directory, "snapshot.sqlite3");

  yield* SqliteClient.SqliteClient.pipe(
    Effect.flatMap((client) => client.backup(target)),
    Effect.provide(SqliteClient.layer({ filename: source, readonly: true }))
  );

  return target;
});

export const databaseSnapshotLayer = (source: string = SEEDED_DATABASE_PATH) =>
  Layer.unwrap(
    snapshot(source).pipe(
      Effect.map((filename) =>
        SqliteClient.layer({ busyTimeout: "5 seconds", filename })
      )
    )
  );

export const DatabaseTest = StoresLive.pipe(
  Layer.provideMerge(databaseSnapshotLayer())
);
