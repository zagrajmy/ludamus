import { Option, Schema } from "effect";

const encodeStringList = Schema.encodeOption(
  Schema.fromJsonString(Schema.Array(Schema.String))
);

export const stringListJson = (values: readonly string[]): string =>
  encodeStringList(values).pipe(Option.getOrElse(() => "[]"));
