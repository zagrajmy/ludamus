import { isMutation, requiresSignIn } from "@zagrajmy/capability/access";
import type { AnyContract } from "@zagrajmy/capability/contract";
import { CrossSiteRequest, SignInRequired } from "@zagrajmy/capability/refusal";
import { Effect, Option, Schema } from "effect";
import { Mac } from "effect/crypto";

export const Admission = Schema.Union([CrossSiteRequest, SignInRequired]);

export interface Requirement {
  readonly capabilityName: string;
  readonly mutation: boolean;
  readonly signIn: boolean;
}

export interface Caller {
  readonly sameOrigin: boolean;
  readonly signedIn: boolean;
}

export const requirementOf = (contract: AnyContract): Requirement => ({
  capabilityName: contract.name,
  mutation: isMutation(contract),
  signIn: requiresSignIn(contract),
});

export const strictestRequirement = (capabilityName: string): Requirement => ({
  capabilityName,
  mutation: true,
  signIn: true,
});

export const admit = Effect.fn("AccessPolicy.admit")(function* admit(
  requirement: Requirement,
  caller: Caller
) {
  const { capabilityName } = requirement;

  if (requirement.mutation && !caller.sameOrigin) {
    return yield* new CrossSiteRequest({ capabilityName });
  }

  if (requirement.signIn && !caller.signedIn) {
    return yield* new SignInRequired({ capabilityName });
  }

  return yield* Effect.void;
});

export const CSRF_COOKIE = "csrftoken";

export const CSRF_FIELD = "csrfmiddlewaretoken";

export const CSRF_HEADER = "x-csrftoken";

const CSRF_ALPHABET =
  "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

const CSRF_LENGTH = 32;

export const newCsrfToken = Effect.sync(() =>
  Array.from(
    globalThis.crypto.getRandomValues(new Uint8Array(CSRF_LENGTH)),
    (byte) => CSRF_ALPHABET.charAt(byte % CSRF_ALPHABET.length)
  ).join("")
);

export const tokensMatch = (expected: string, presented: string) =>
  Mac.timingSafeEqual(
    new TextEncoder().encode(expected),
    new TextEncoder().encode(presented)
  );

export const writeOriginAdmitted = (
  options: Readonly<{
    cookieToken: Option.Option<string>;
    presentedToken: Option.Option<string>;
    sameOrigin: boolean;
  }>
) =>
  Option.match(options.presentedToken, {
    onNone: () => options.sameOrigin,
    onSome: (presented) =>
      Option.exists(options.cookieToken, (expected) =>
        tokensMatch(expected, presented)
      ),
  });

export const refuseWithoutUser = <A, E, R>(
  contract: AnyContract,
  run: Effect.Effect<A, E, R>
) =>
  requiresSignIn(contract)
    ? Effect.die(new SignInRequired({ capabilityName: contract.name }))
    : run;
