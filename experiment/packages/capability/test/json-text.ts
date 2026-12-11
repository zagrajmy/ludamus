import { flow, Result, Schema } from "effect";

export const jsonText = flow(
  Schema.encodeUnknownResult(Schema.fromJsonString(Schema.Unknown)),
  Result.getOrThrow
);
