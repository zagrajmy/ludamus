import { Schema } from "effect";

import { NamedId } from "../schemas.js";

export const EventCreateFlags = Schema.Struct({
  events: Schema.Array(NamedId),
  latestId: Schema.OptionFromOptional(Schema.Int),
});

export type EventCreateFlags = typeof EventCreateFlags.Type;
