import { Schema } from "effect";

export class NoEligibleWindowError extends Schema.TaggedError<
  NoEligibleWindowError,
  { readonly brand: unique symbol }
>()("NoEligibleWindowError", {}) {}
