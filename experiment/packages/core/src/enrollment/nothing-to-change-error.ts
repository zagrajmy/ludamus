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
