import { Effect, Random } from "effect";

import { StoreError } from "./ports/store-error.js";
import { PROPOSAL_SLUG_ATTEMPTS, slugCandidates } from "./proposal/slugify.js";

const SUFFIX_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

const SUFFIX_LENGTH = 5;

const slugSuffix = Effect.fn("Slug.suffix")(function* slugSuffix() {
  const picks = yield* Effect.forEach(
    Array.from({ length: SUFFIX_LENGTH }),
    () => Random.nextIntBetween(0, SUFFIX_ALPHABET.length - 1)
  );

  return picks.map((index) => SUFFIX_ALPHABET.charAt(index)).join("");
});

export const uniqueSlug = Effect.fn("Slug.unique")(function* uniqueSlug<E>(
  options: Readonly<{
    title: string;
    fallback: string;
    exists: (slug: string) => Effect.Effect<boolean, E>;
  }>
) {
  const suffixes = yield* Effect.forEach(
    Array.from({ length: PROPOSAL_SLUG_ATTEMPTS - 1 }),
    () => slugSuffix()
  );

  for (const candidate of slugCandidates({ ...options, suffixes })) {
    if (!(yield* options.exists(candidate))) {
      return candidate;
    }
  }

  return yield* new StoreError({
    operation: "Slug.unique",
    reason: "SlugCollisionError",
  });
});
