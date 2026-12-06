import { Data } from "effect";

export class RawHtmlSlotMissing extends Data.TaggedError("RawHtmlSlotMissing")<{
  readonly slot: string;
}> {}
