import { Schema } from "effect";

export class InvalidStoreInput extends Schema.TaggedError<
  InvalidStoreInput,
  { readonly brand: unique symbol }
>()("InvalidStoreInput", {
  operation: Schema.String,
  reason: Schema.String,
}) {
  override get message(): string {
    return `${this.operation} rejected its input: ${this.reason}`;
  }
}
