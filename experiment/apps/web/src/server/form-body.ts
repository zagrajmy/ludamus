import { Effect, Schema } from "effect";

export class UnreadableFormBody extends Schema.TaggedError<
  UnreadableFormBody,
  { readonly brand: unique symbol }
>()("UnreadableFormBody", {
  cause: Schema.Defect(),
}) {}

export const postedFormData = (request: Request) =>
  Effect.tryPromise({
    catch: (cause) => new UnreadableFormBody({ cause }),
    try: () => request.formData(),
  }).pipe(
    Effect.tapError((unreadable) =>
      Effect.logWarning("form body unreadable", unreadable.cause)
    ),
    Effect.orElseSucceed(() => new FormData())
  );
