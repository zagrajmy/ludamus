import { EnrollmentStoreError } from "@zagrajmy/core/enrollment/errors";
import { MembershipApiError } from "@zagrajmy/core/enrollment/membership-api-error";
import { ClaimTokens } from "@zagrajmy/core/enrollment/ports/claim-tokens";
import { EnrollmentTransaction } from "@zagrajmy/core/enrollment/ports/enrollment-transaction";
import { OfferExpiryScheduler } from "@zagrajmy/core/enrollment/ports/offer-expiry-scheduler";
import { TicketApi } from "@zagrajmy/core/enrollment/ports/ticket-api";
import { DateTime, Effect, Layer } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql/SqlClient";
import { isSqlError } from "effect/sql/SqlError";

const CLAIM_TOKEN_BYTES = 48;

export const EnrollmentTransactionLive = Layer.effect(
  EnrollmentTransaction,
  Effect.gen(function* makeEnrollmentTransaction() {
    const sql = yield* SqlClient;

    return EnrollmentTransaction.of({
      atomic: (effect) =>
        sql.withTransaction(effect).pipe(
          Effect.mapError((failure) =>
            isSqlError(failure)
              ? new EnrollmentStoreError({
                  operation: "EnrollmentTransaction.atomic",
                  reason: failure.reason._tag,
                })
              : failure
          )
        ),
    });
  })
);

export const ClaimTokensLive = Layer.effect(
  ClaimTokens,
  Effect.gen(function* makeClaimTokens() {
    const random = yield* SecureRandom.SecureRandom;

    return ClaimTokens.of({
      next: random
        .randomBytes(CLAIM_TOKEN_BYTES)
        .pipe(Effect.map((bytes) => Buffer.from(bytes).toString("base64url"))),
    });
  })
).pipe(Layer.provide(SecureRandom.layerWebCrypto));

export const OfferExpirySchedulerLive = Layer.succeed(OfferExpiryScheduler, {
  scheduleExpiry: (expiry) =>
    Effect.logInfo(
      "offer deadline recorded; the expireOffers sweep releases it"
    ).pipe(
      Effect.annotateLogs({
        participationId: expiry.participationId,
        runAt: DateTime.formatIso(expiry.runAt),
      })
    ),
});

export const NoTicketApiLive = Layer.succeed(TicketApi, {
  fetchMembershipCount: () =>
    Effect.fail(new MembershipApiError({ reason: "no ticketing integration" })),
});
