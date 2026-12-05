import { Data } from "effect";

import type { IslandName } from "../../client/effect-ui/shell/islands.js";

export class IslandSlotMissing extends Data.TaggedError("IslandSlotMissing")<{
  readonly island: IslandName;
}> {}
