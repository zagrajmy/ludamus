import { Schema } from "effect";

export const AvatarPerson = Schema.Struct({
  avatarUrl: Schema.OptionFromOptional(Schema.String),
  name: Schema.String,
});

export type AvatarPerson = typeof AvatarPerson.Type;
