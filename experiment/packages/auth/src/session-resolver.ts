import { AppConfig } from "@zagrajmy/core";
import { DjangoSessionStore, UserStore } from "@zagrajmy/database";
import type { UserRow } from "@zagrajmy/database";
import { Context, DateTime, Effect, Layer, Option, Redacted } from "effect";
import type { Digest, Mac } from "effect/crypto";

import {
  decodeSessionData,
  sessionAuthHash,
  SigningCryptoLive,
} from "./django-signing.js";

export class SessionResolver extends Context.Service<
  SessionResolver,
  {
    readonly fromCookieHeader: (
      cookieHeader: string | null
    ) => Effect.Effect<Option.Option<UserRow>>;
  }
>()("@zagrajmy/auth/SessionResolver") {}

export const SESSION_COOKIE = "sessionid";

export const cookieValue = (cookieHeader: string | null, name: string) => {
  if (cookieHeader === null) {
    return Option.none<string>();
  }

  for (const pair of cookieHeader.split(";")) {
    const separator = pair.indexOf("=");
    const key = (separator === -1 ? pair : pair.slice(0, separator)).trim();

    if (key === name) {
      return Option.some(pair.slice(separator + 1).trim());
    }
  }

  return Option.none<string>();
};

export const SessionResolverLive = Layer.effect(
  SessionResolver,
  Effect.gen(function* makeSessionResolver() {
    const secret = Redacted.value((yield* AppConfig).secretKey);
    const signing = yield* Effect.context<Digest.Digest | Mac.Mac>();
    const sessions = yield* DjangoSessionStore;
    const users = yield* UserStore;

    const resolve = Effect.fn("SessionResolver.resolve")(function* resolve(
      sessionKey: string
    ) {
      const row = yield* sessions.read(sessionKey);

      if (Option.isNone(row)) {
        return Option.none<UserRow>();
      }

      const expires = DateTime.make(
        `${row.value.expireDate.replace(" ", "T")}Z`
      );

      const now = yield* DateTime.now;

      if (Option.isSome(expires) && DateTime.isLessThan(expires.value, now)) {
        return Option.none<UserRow>();
      }

      const payload = yield* decodeSessionData(row.value.sessionData, secret);
      const userId = Number(payload._auth_user_id);

      if (!Number.isInteger(userId)) {
        return Option.none<UserRow>();
      }

      const user = yield* users.byId(userId);

      if (Option.isNone(user) || user.value.isActive !== 1) {
        return Option.none<UserRow>();
      }

      const authHash = yield* sessionAuthHash(user.value.password, secret);

      return payload._auth_user_hash === authHash
        ? user
        : Option.none<UserRow>();
    });

    return SessionResolver.of({
      fromCookieHeader: (cookieHeader) =>
        cookieValue(cookieHeader, SESSION_COOKIE).pipe(
          Option.match({
            onNone: () => Effect.succeedNone,
            onSome: (key) =>
              resolve(key).pipe(
                Effect.provide(signing),
                Effect.tapError((rejection) =>
                  Effect.logWarning("session rejected", rejection)
                ),
                Effect.orElseSucceed(() => Option.none<UserRow>())
              ),
          })
        ),
    });
  })
).pipe(Layer.provide(SigningCryptoLive));
