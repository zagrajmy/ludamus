import * as Coolify from "@lachieh/alchemy-coolify";
import { RemovalPolicy } from "alchemy";
import { Effect, Schema } from "effect";

const Stage = Schema.Literals(["staging", "production-coolify"]);
const Required = Schema.NonEmptyString.check(Schema.isTrimmed());
const Placement = Schema.Struct({
  projectUuid: Required,
  environmentName: Required,
  serverUuid: Required,
  destinationUuid: Required,
});

export const image = "ghcr.io/zagrajmy/ludamus-rust";
export const appName = (stage: typeof Stage.Type) => `ludamus-rust-${stage}`;
export const stageName = Schema.decodeUnknownSync(Stage);
export const placement = Schema.decodeUnknownSync(Schema.fromJsonString(Placement), {
  onExcessProperty: "error",
});

export const rustServer = (stage: typeof Stage.Type, target: typeof Placement.Type) =>
  Effect.gen(function* () {
    const app = yield* Coolify.Application("Rust", {
      ...target,
      name: appName(stage),
      image,
      port: 8000,
    }).pipe(RemovalPolicy.protect());

    yield* Coolify.PersistentStorage("Sessions", {
      applicationUuid: app.uuid,
      name: "sessions",
      mountPath: "/app/laravel-rust/storage/framework/sessions",
    }).pipe(RemovalPolicy.protect());

    return { RUST_APP_UUID: app.uuid };
  });
