import { Effect, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

export const API_PREFIX = "/api";

export class ApiRefused extends Schema.TaggedError<
  ApiRefused,
  { readonly brand: unique symbol }
>()("ApiRefused", {
  status: Schema.Int,
}) {}

export const postApi = (path: `/${string}`, body: Schema.Json) =>
  HttpClient.execute(
    HttpClientRequest.post(`${API_PREFIX}${path}`).pipe(
      HttpClientRequest.bodyJsonUnsafe(body)
    )
  ).pipe(Effect.provide(FetchHttpClient.layer));
