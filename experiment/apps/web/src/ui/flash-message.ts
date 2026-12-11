import { Schema } from "effect";

export const FlashLevel = Schema.Literals([
  "error",
  "info",
  "success",
  "warning",
]);

export type FlashLevel = typeof FlashLevel.Type;

export const Flash = Schema.Struct({
  id: Schema.String,
  level: FlashLevel,
  text: Schema.String,
});

export type Flash = typeof Flash.Type;
