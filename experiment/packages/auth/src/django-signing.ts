import { Buffer } from "node:buffer";
import { inflateSync } from "node:zlib";

import { Data, Effect, Layer, Schema } from "effect";
import { Digest, Mac, SecureRandom } from "effect/crypto";

export class InvalidSession extends Data.TaggedError("InvalidSession")<{
  readonly reason: string;
}> {}

export const SigningCryptoLive = Layer.mergeAll(
  Digest.layerWebCrypto,
  Mac.layerWebCrypto
).pipe(Layer.provide(SecureRandom.layerWebCrypto));

const SESSION_KEY_SALT = "django.contrib.sessions.SessionStore";

const SessionPayload = Schema.Struct({
  _auth_user_backend: Schema.optional(Schema.String),
  _auth_user_hash: Schema.optional(Schema.String),
  _auth_user_id: Schema.optional(Schema.String),
});

export type SessionPayload = typeof SessionPayload.Type;

const utf8 = (value: string) => Buffer.from(value, "utf-8");

const base64UrlDecode = (value: string) => Buffer.from(value, "base64url");

const saltedHmac = Effect.fn("DjangoSigning.saltedHmac")(
  function* saltedHmac(keySalt: string, value: string, secret: string) {
    const keyBytes = yield* (yield* Digest.Digest).digest(
      Digest.sha256,
      utf8(`${keySalt}${secret}`)
    );

    const key = yield* Mac.key(Mac.hmacSha256, keyBytes);
    const tag = yield* (yield* Mac.Mac).sign(key, utf8(value));

    return Buffer.from(tag);
  },
  Effect.mapError(() => new InvalidSession({ reason: "signing failed" }))
);

const signature = (salt: string, value: string, secret: string) =>
  saltedHmac(`${salt}signer`, value, secret).pipe(
    Effect.map((tag) => tag.toString("base64url"))
  );

const constantTimeEqual = (left: string, right: string) =>
  Mac.timingSafeEqual(utf8(left), utf8(right));

export const sessionAuthHash = (password: string, secret: string) =>
  saltedHmac(
    "django.contrib.auth.models.AbstractBaseUser.get_session_auth_hash",
    password,
    secret
  ).pipe(Effect.map((tag) => tag.toString("hex")));

export const decodeSessionData = (sessionData: string, secret: string) =>
  Effect.gen(function* decodeDjangoSession() {
    const lastColon = sessionData.lastIndexOf(":");

    if (lastColon === -1) {
      return yield* new InvalidSession({ reason: "no signature" });
    }

    const signedValue = sessionData.slice(0, lastColon);
    const providedSignature = sessionData.slice(lastColon + 1);

    const expected = yield* signature(SESSION_KEY_SALT, signedValue, secret);

    if (!constantTimeEqual(expected, providedSignature)) {
      return yield* new InvalidSession({ reason: "bad signature" });
    }

    const timestampColon = signedValue.lastIndexOf(":");

    if (timestampColon === -1) {
      return yield* new InvalidSession({ reason: "no timestamp" });
    }

    const encoded = signedValue.slice(0, timestampColon);
    const compressed = encoded.startsWith(".");
    const raw = base64UrlDecode(compressed ? encoded.slice(1) : encoded);

    const json = yield* Effect.try({
      catch: () => new InvalidSession({ reason: "undecodable payload" }),
      try: () => (compressed ? inflateSync(raw) : raw).toString("utf-8"),
    });

    return yield* Schema.decodeEffect(Schema.fromJsonString(SessionPayload))(
      json
    ).pipe(
      Effect.mapError(
        () => new InvalidSession({ reason: "unexpected payload" })
      )
    );
  });
