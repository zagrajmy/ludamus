import { Schema } from "effect";

export class DuplicateName extends Schema.TaggedError<
  DuplicateName,
  { readonly brand: unique symbol }
>()("DuplicateName", {
  entity: Schema.String,
  takenName: Schema.String,
}) {
  override get message(): string {
    return `${this.entity} named ${this.takenName} already exists`;
  }
}
