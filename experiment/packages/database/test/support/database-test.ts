import { NodeServices } from "@effect/platform-node";
import { Layer } from "effect";

import { DatabaseTest as DatabaseOnFileSystem } from "../../src/database-test.js";

export const DatabaseTest = DatabaseOnFileSystem.pipe(
  Layer.provide(NodeServices.layer)
);
