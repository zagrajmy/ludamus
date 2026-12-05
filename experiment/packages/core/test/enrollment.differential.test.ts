import { describe, expect, it } from "@effect/vitest";
import { Option, Predicate, Result, Schema } from "effect";

import {
  EnrollmentWindowPolicy,
  EnrollmentWrite,
  ExistingParticipation,
  SubmittedPerson,
  memberRequests,
  processEnrollments,
} from "../src/enrollment/enroll.js";
import {
  ExpiryDecision,
  decideClaim,
  decideDecline,
  decideExpiry,
  decideMembershipLookup,
  membershipOutcome,
  planFillFreedSeats,
  promotionEffects,
} from "../src/enrollment/promotion.js";
import type {
  PromotionEffects,
  PromotionWrite,
} from "../src/enrollment/promotion.js";
import { rosterChoices, runsSession } from "../src/enrollment/roster.js";
import type { RosterFacts } from "../src/enrollment/roster.js";
import {
  distinctRecipients,
  isValidWindowPeriod,
  selectPromotableParties,
} from "../src/enrollment/rules.js";
import {
  EnrollmentWindowRules,
  Offer,
  PromotionState,
} from "../src/enrollment/schemas.js";
import type { UserEnrollmentConfig } from "../src/enrollment/schemas.js";
import {
  activeWindows,
  allowanceWindows,
  canEnroll,
  canEnrollNow,
  canSeat,
  eligibleWindows,
  policyAvailableSlots,
  policyEffectiveParticipantsLimit,
  policyForActor,
  policyForAnonymous,
  policyForGuest,
  policyIsFull,
  policyMaxWaitlistSessions,
  policyPercentageSlots,
  requiresSlotAllowance,
  restrictsEveryone,
  seatingWindow,
  sessionEffectiveParticipantsLimit,
  sessionIsFull,
  sessionSeatsLeft,
  viewerAccess,
} from "../src/enrollment/windows.js";
import type { EnrollmentPolicy } from "../src/enrollment/windows.js";
import { ParticipationStatus } from "../src/participation.js";
import distinctRecipientsCases from "./fixtures/differential/distinct_recipients.json" with { type: "json" };
import policyCases from "./fixtures/differential/enrollment_policy.json" with { type: "json" };
import fillFreedSeatsCases from "./fixtures/differential/fill_freed_seats.json" with { type: "json" };
import windowPeriodCases from "./fixtures/differential/is_valid_window_period.json" with { type: "json" };
import memberSubmitCases from "./fixtures/differential/member_submit.json" with { type: "json" };
import membershipCases from "./fixtures/differential/membership_lookup.json" with { type: "json" };
import offerCases from "./fixtures/differential/offer_resolution.json" with { type: "json" };
import personFieldCases from "./fixtures/differential/person_field.json" with { type: "json" };
import selectCases from "./fixtures/differential/select_promotable_parties.json" with { type: "json" };
import viewerAccessCases from "./fixtures/differential/viewer_access.json" with { type: "json" };
import eligibilityCases from "./fixtures/differential/window_eligibility.json" with { type: "json" };
import { iso, isoOrNull, replay } from "./support/differential.js";
import type { Json } from "./support/differential.js";

const Instant = Schema.DateTimeUtcFromString;

const promotionWriteJson = (write: PromotionWrite): Json =>
  Predicate.isTagged(write, "Confirm")
    ? { op: "confirm", participationIds: write.participationIds }
    : {
        claimToken: write.claimToken,
        offerExpiresAt: iso(write.offerExpiresAt),
        offeredAt: iso(write.offeredAt),
        op: "offer",
        participationIds: write.participationIds,
      };

const effectsJson = (effects: PromotionEffects): Json => ({
  expiries: effects.expiries.map((expiry) => ({
    participationId: expiry.participationId,
    runAt: iso(expiry.runAt),
  })),
  notifications: [
    ...effects.promotions.map((n) => ({ kind: "promoted", ...n })),
    ...effects.offers.map((n) => ({
      ...n,
      kind: "offered",
      offerExpiresAt: iso(n.offerExpiresAt),
    })),
  ],
  offered: effects.result.offered,
  promoted: effects.result.promoted,
  writes: effects.writes.map(promotionWriteJson),
});

const policyJson = (
  policy: EnrollmentPolicy<EnrollmentWindowRules>,
  seats: { readonly participantsLimit: number; readonly enrolledCount: number }
): Json => {
  const seating = seatingWindow(policy);

  return {
    availableSlots: policyAvailableSlots({ policy, ...seats }),
    canEnroll: canEnroll(policy),
    effectiveParticipantsLimit: policyEffectiveParticipantsLimit({
      participantsLimit: seats.participantsLimit,
      policy,
    }),
    isFull: policyIsFull({ policy, ...seats }),
    maxWaitlistSessions: policyMaxWaitlistSessions(policy),
    percentageSlots: policyPercentageSlots(policy),
    requiresSlotAllowance: requiresSlotAllowance(policy),
    seatingWindowId: Option.isSome(seating) ? seating.value.pk : null,
    windowIds: policy.windows.map((window) => window.pk),
  };
};

const SeatingInput = Schema.Struct({
  enrolledCount: Schema.Int,
  participantsLimit: Schema.Int,
  viewerIsConfigured: Schema.Boolean,
  windows: Schema.Array(EnrollmentWindowPolicy),
});

describe("differential: specs.enrollment", () => {
  it("select_promotable_parties picks the parties Python picks", () => {
    const mismatches = replay({
      cases: selectCases.cases,
      input: PromotionState,
      run: (state) =>
        selectPromotableParties(state).map((party) =>
          party.map((member) => member.participationId)
        ),
    });

    expect(selectCases.cases.length).toBeGreaterThan(300);
    expect(mismatches.slice(0, 3)).toEqual([]);
  });

  it("is_valid_window_period agrees on every period", () => {
    const mismatches = replay({
      cases: windowPeriodCases.cases,
      input: Schema.Struct({ endTime: Instant, startTime: Instant }),
      run: isValidWindowPeriod,
    });

    expect(windowPeriodCases.cases.length).toBeGreaterThan(250);
    expect(mismatches.slice(0, 3)).toEqual([]);
  });

  it("distinct_recipients keeps first mentions in order", () => {
    const mismatches = replay({
      cases: distinctRecipientsCases.cases,
      input: Schema.Array(Schema.Int),
      run: distinctRecipients,
    });

    expect(distinctRecipientsCases.cases.length).toBeGreaterThan(250);
    expect(mismatches.slice(0, 3)).toEqual([]);
  });
});

describe("differential: WaitlistPromotionService", () => {
  it("fill_freed_seats writes, notifies and schedules what Python does", () => {
    const mismatches = replay({
      cases: fillFreedSeatsCases.cases,
      input: Schema.Struct({
        now: Instant,
        state: Schema.NullOr(PromotionState),
      }),
      run: ({ state, now }) =>
        effectsJson(
          promotionEffects({
            claimToken: (index) => `token-${index + 1}`,
            plan: planFillFreedSeats({ now, state }),
          })
        ),
    });

    expect(fillFreedSeatsCases.cases.length).toBeGreaterThan(200);
    expect(mismatches.slice(0, 3)).toEqual([]);
  });

  it("claim, decline and expire resolve offers like Python", () => {
    const mismatches = replay({
      cases: offerCases.cases,
      input: Schema.Struct({
        conflictedUserIds: Schema.Array(Schema.Int),
        now: Instant,
        offer: Schema.NullOr(Offer),
        op: Schema.Literals(["claim", "decline", "expire"]),
      }),
      run: ({ op, offer, now, conflictedUserIds }): Json => {
        if (op === "claim") {
          const decision = decideClaim({ conflictedUserIds, now, offer });

          return {
            claim: decision.result,
            notifications: [],
            writes: [
              ...(decision.drop.length === 0
                ? []
                : [{ op: "drop", participationIds: decision.drop }]),
              ...(decision.markClaimed === null
                ? []
                : [
                    {
                      claimedAt: iso(decision.markClaimed.claimedAt),
                      op: "markClaimed",
                      participationIds: decision.markClaimed.participationIds,
                    },
                  ]),
            ],
          };
        }

        if (op === "decline") {
          const decision = decideDecline(offer);

          return {
            claim: decision.result,
            notifications: [],
            writes:
              decision.refillSessionId === null
                ? []
                : [{ op: "drop", participationIds: decision.drop }],
          };
        }

        const expiry = decideExpiry({ now, offer });

        const refill = promotionEffects({
          claimToken: (index) => `token-${index + 1}`,
          plan: planFillFreedSeats({ now, state: null }),
        });

        return ExpiryDecision.guards.StillOpen(expiry)
          ? { notifications: [], offered: [], promoted: [], writes: [] }
          : {
              notifications: expiry.notifications.map((n) => ({
                kind: "offerExpired",
                ...n,
              })),
              offered: refill.result.offered,
              promoted: refill.result.promoted,
              writes: [{ op: "drop", participationIds: expiry.drop }],
            };
      },
    });

    expect(offerCases.cases.length).toBeGreaterThan(100);
    expect(mismatches.slice(0, 3)).toEqual([]);
  });

  it("get_or_create_user_enrollment_config asks and writes what Python does", () => {
    const mismatches = replay({
      cases: membershipCases.cases,
      input: Schema.Struct({
        apiAnswer: Schema.NullOr(Schema.Int),
        existing: Schema.NullOr(
          Schema.Struct({
            allowedSlots: Schema.Int,
            lastCheck: Schema.NullOr(Instant),
          })
        ),
        now: Instant,
      }),
      run: ({ apiAnswer, existing, now }): Json => {
        const config: UserEnrollmentConfig | null =
          existing === null
            ? null
            : { ...existing, userEmail: "u@example.com" };

        const lookup = decideMembershipLookup({ existing: config, now });

        const outcome = membershipOutcome({
          existing: config,
          lookup,
          membershipCount: apiAnswer,
          now,
        });

        const { write } = outcome;

        return {
          askedApi: lookup === "refresh" || lookup === "create",
          returnedAllowedSlots: outcome.allowedSlots,
          writes:
            write === null
              ? []
              : [
                  Predicate.isTagged(write, "UpdateUserConfig")
                    ? {
                        allowedSlots: write.allowedSlots,
                        lastCheck: iso(write.lastCheck),
                        op: "update",
                      }
                    : {
                        allowedSlots: write.allowedSlots,
                        fetchedFromApi: write.fetchedFromApi,
                        lastCheck: iso(write.lastCheck),
                        op: "create",
                      },
                ],
        };
      },
    });

    expect(membershipCases.cases.length).toBeGreaterThan(100);
    expect(mismatches.slice(0, 3)).toEqual([]);
  });
});

describe("differential: enrollment windows", () => {
  it("EnrollmentPolicy answers every query like Python", () => {
    const mismatches = replay({
      cases: policyCases.cases,
      input: Schema.Struct({
        enrolledCount: Schema.Int,
        isConfiguredUser: Schema.Boolean,
        participantsLimit: Schema.Int,
        windows: Schema.Array(EnrollmentWindowRules),
      }),
      run: ({ windows, isConfiguredUser, ...seats }) => ({
        forActor: policyJson(
          policyForActor({ isConfiguredUser, windows }),
          seats
        ),
        forAnonymous: policyJson(policyForAnonymous(windows), seats),
        forGuest: policyJson(policyForGuest(windows), seats),
        restrictsEveryone: restrictsEveryone(windows),
      }),
    });

    expect(policyCases.cases.length).toBeGreaterThan(250);
    expect(mismatches.slice(0, 3)).toEqual([]);
  });

  it("viewer_access opens the windows Python opens", () => {
    const mismatches = replay({
      cases: viewerAccessCases.cases,
      input: Schema.Struct({
        configuredWindowIds: Schema.Array(Schema.Int),
        now: Instant,
        windows: Schema.Array(EnrollmentWindowRules),
      }),
      run: (input) => {
        const access = viewerAccess(input);

        return {
          canEnrollNow: canEnrollNow(access),
          openWindowIds: access.openWindowIds,
          opensAt: isoOrNull(access.opensAt),
        };
      },
    });

    expect(viewerAccessCases.cases.length).toBeGreaterThan(250);
    expect(mismatches.slice(0, 3)).toEqual([]);
  });

  it("Event/EnrollmentConfig/Session seat rules agree", () => {
    const mismatches = replay({
      cases: eligibilityCases.cases,
      input: Schema.Struct({
        enrolledCount: Schema.Int,
        now: Instant,
        participantsLimit: Schema.Int,
        sessionStartTime: Schema.NullOr(Instant),
        windows: Schema.Array(EnrollmentWindowRules),
      }),
      run: ({
        windows,
        now,
        participantsLimit,
        sessionStartTime,
        enrolledCount,
      }) => {
        const eligible = eligibleWindows({
          now,
          participantsLimit,
          startTime: sessionStartTime,
          windows,
        });

        const effective = sessionEffectiveParticipantsLimit({
          now,
          participantsLimit,
          startTime: sessionStartTime,
          windows,
        });

        return {
          activeIds: activeWindows({ now, windows }).map((w) => w.pk),
          allowanceIds: allowanceWindows({ now, windows }).map((w) => w.pk),
          canSeatIds: windows
            .filter((window) =>
              canSeat({
                participantsLimit,
                startTime: sessionStartTime,
                window,
              })
            )
            .map((w) => w.pk),
          effectiveParticipantsLimit: effective,
          eligibleIds: eligible.map((w) => w.pk),
          isFull: sessionIsFull({
            effectiveParticipantsLimit: effective,
            enrolledCount,
            participantsLimit,
          }),
          seatsLeft: sessionSeatsLeft({
            effectiveParticipantsLimit: effective,
            enrolledCount,
          }),
        };
      },
    });

    expect(eligibilityCases.cases.length).toBeGreaterThan(250);
    expect(mismatches.slice(0, 3)).toEqual([]);
  });
});

const memberWriteJson = (writes: readonly EnrollmentWrite[]): Json[] => {
  const removed = writes.filter((write) =>
    Predicate.isTagged(write, "RemoveGuest")
  );

  return writes.flatMap((write): Json[] =>
    EnrollmentWrite.match(write, {
      AddGuests: ({ count, partyId }) => [{ count, op: "addGuests", partyId }],
      Delete: ({ userId }) => [{ op: "release", userId }],
      HoldSeat: ({ partyId, userId }) => [{ op: "holdSeat", partyId, userId }],
      RemoveGuest: () =>
        write === removed[0]
          ? [{ count: removed.length, op: "releaseGuests" }]
          : [],
      Save: ({ partyId, status, userId }) => [
        { op: "seat", partyId, status, userId },
      ],
    })
  );
};

describe("differential: MemberEnrollmentService", () => {
  it("person_field offers the moves Python offers", () => {
    const mismatches = replay({
      cases: personFieldCases.cases,
      input: Schema.Struct({
        canEnroll: Schema.Boolean,
        canJoinWl: Schema.Boolean,
        hasConflict: Schema.Boolean,
        hasEmail: Schema.Boolean,
        isHost: Schema.Boolean,
        isMember: Schema.Boolean,
        memberCanEnroll: Schema.Boolean,
        needsAccept: Schema.Boolean,
        restrictedOut: Schema.Boolean,
        status: Schema.NullOr(ParticipationStatus),
      }),
      run: (person): Json => {
        const facts: RosterFacts = {
          hasConflict: person.hasConflict,
          hasTimeConflict: false,
          isHost: person.isHost,
          isMember: person.isMember,
          isViewer: false,
          memberCanEnroll: person.memberCanEnroll,
          needsAccept: person.needsAccept,
          person: {
            avatarUrl: "",
            email: person.hasEmail ? "u@example.com" : "",
            id: 1,
            isActive: true,
            name: "user-1",
            slug: "user-1",
            useGravatar: false,
          },
          status: person.status,
          waitingSessions: person.canJoinWl ? 0 : 1,
        };

        return {
          choices: [
            ...rosterChoices(facts, {
              maxWaitlistSessions: 1,
              restrictedOut: person.restrictedOut,
              userCanEnroll: person.canEnroll,
            }),
          ].toSorted(),
          sessionHost: runsSession(facts),
        };
      },
    });

    expect(personFieldCases.cases.length).toBeGreaterThan(250);
    expect(mismatches.slice(0, 3)).toEqual([]);
  });

  it("submit routes, refuses, seats and releases what Python does", () => {
    const mismatches = replay({
      cases: memberSubmitCases.cases,
      input: Schema.Struct({
        ...SeatingInput.fields,
        conflictedUserIds: Schema.Array(Schema.Int),
        desired: Schema.Boolean,
        guestCount: Schema.NullOr(Schema.Int),
        guests: Schema.NullOr(Schema.Int),
        locked: Schema.Struct({
          conflictedUserIds: Schema.Array(Schema.Int),
          enrolledCount: Schema.Int,
          guestCount: Schema.Int,
          hostIds: Schema.Array(Schema.Int),
          participations: Schema.Array(ExistingParticipation),
          shadowbannedUserIds: Schema.Array(Schema.Int),
        }),
        partyId: Schema.NullOr(Schema.Int),
        people: Schema.Array(SubmittedPerson),
      }),
      run: (submit): Json => {
        const seating = {
          eligibleWindows: submit.windows,
          enrolledCount: submit.enrolledCount,
          participantsLimit: submit.participantsLimit,
          viewerIsConfigured: submit.viewerIsConfigured,
        };

        const planned = memberRequests({
          conflictedUserIds: submit.conflictedUserIds,
          desired: submit.desired,
          guestCount: submit.guestCount,
          guests: submit.guests,
          people: submit.people,
          seating,
        });

        if (Result.isFailure(planned)) {
          return Predicate.isTagged(planned.failure, "NothingToChangeError")
            ? { error: "nothing_to_change", quiet: planned.failure.quiet }
            : { error: "no_eligible_window" };
        }

        const { locked } = submit;

        const outcome = processEnrollments({
          guestsTarget: planned.success.guestsTarget,
          partyId: submit.partyId,
          requests: planned.success.requests,
          session: {
            ...seating,
            conflictedUserIds: locked.conflictedUserIds,
            enrolledCount: locked.enrolledCount,
            guestParticipationIds: Array.from(
              { length: locked.guestCount },
              (_, index) => index + 1
            ),
            hostIds: locked.hostIds,
            participations: locked.participations,
            shadowbannedUserIds: locked.shadowbannedUserIds,
          },
        });

        if (Result.isFailure(outcome)) {
          return Predicate.isTagged(outcome.failure, "NothingToChangeError")
            ? { error: "nothing_to_change", quiet: outcome.failure.quiet }
            : {
                available: outcome.failure.available,
                blameGuests: outcome.failure.blameGuests,
                error: "seats_short",
                requested: outcome.failure.requested,
              };
        }

        const batch = outcome.success;

        return {
          cancelled: batch.cancelledUsers,
          enrolled: batch.confirmedUsers,
          enrolledMembers: batch.enrolledMemberUserIds,
          guestTotal: batch.guestTotal,
          held: batch.heldSeats.map((held) => held.name),
          refill: batch.freedSeat,
          signedUp: batch.signedUpUsers,
          skipped: batch.skippedUsers,
          waitlisted: batch.waitingUsers,
          writes: memberWriteJson(batch.writes),
        };
      },
    });

    expect(memberSubmitCases.cases.length).toBeGreaterThan(800);
    expect(mismatches.slice(0, 3)).toEqual([]);
  });
});
