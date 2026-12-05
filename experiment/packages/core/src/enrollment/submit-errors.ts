import { Schema } from "effect";

export class NothingToChangeError extends Schema.TaggedError<
  NothingToChangeError,
  { readonly brand: unique symbol }
>()("NothingToChangeError", {
  quiet: Schema.Boolean,
}) {
  override get message(): string {
    return this.quiet
      ? "No changes."
      : "Please select at least one user to enroll.";
  }
}

export class NoEligibleWindowError extends Schema.TaggedError<
  NoEligibleWindowError,
  { readonly brand: unique symbol }
>()("NoEligibleWindowError", {}) {
  override get message(): string {
    return "No enrollment configuration is available for this session.";
  }
}
