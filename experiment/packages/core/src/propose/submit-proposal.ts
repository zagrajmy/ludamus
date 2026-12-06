import { implement } from "@zagrajmy/capability/implement";
import { Effect, Option, Predicate } from "effect";

import type { OfferedTime } from "../availability.js";
import { submitProposalContract } from "../contracts.js";
import { PersonalDataFieldId } from "../ids.js";
import { ClientIp } from "../ports/client-ip.js";
import { FacilitatorStore } from "../ports/facilitator-store.js";
import { FieldStore } from "../ports/field-store.js";
import { ProposerStore } from "../ports/proposer-store.js";
import { SessionStore } from "../ports/session-store.js";
import { SubmissionThrottle } from "../ports/submission-throttle.js";
import { StoreTransaction } from "../ports/transaction.js";
import { normalizeDuration } from "../proposal/durations.js";
import { isEmptyAnswer } from "../proposal/fields.js";
import type { FieldAnswer, OrganizerField } from "../proposal/fields.js";
import {
  PROPOSAL_RATE_LIMIT_SECONDS,
  discordAnswer,
  proposalRateLimitKey,
} from "../proposal/rules.js";
import { uniqueSlug } from "../unique-slug.js";
import { publicDisplayName } from "../user.js";
import { loadWizard, requireChosen, resolveCategory } from "./context.js";
import type { Wizard } from "./context.js";
import type { DetailsAnswers, PersonalAnswers } from "./schemas.js";
import { checkDays, checkDetails, checkPersonal } from "./steps.js";
import { SubmissionThrottled } from "./submission-throttled.js";

const answeredByPrefix = (
  answers: Readonly<Record<string, FieldAnswer>>,
  prefix: string
): readonly (readonly [string, FieldAnswer])[] =>
  Object.entries(answers).flatMap(([key, value]) => {
    if (!key.startsWith(`${prefix}_`)) {
      return [];
    }

    const slug = key.slice(prefix.length + 1);

    return slug.endsWith("_custom") || isEmptyAnswer(value)
      ? []
      : [[slug, value] as const];
  });

const throttleAnonymous = Effect.fn("Propose.throttleAnonymous")(
  function* throttleAnonymous(wizard: Wizard) {
    if (Option.isSome(wizard.viewer)) {
      return yield* Effect.void;
    }

    const throttle = yield* SubmissionThrottle;
    const ip = Option.getOrElse(yield* ClientIp, () => "");

    const free = yield* throttle.reserve({
      key: proposalRateLimitKey({ eventId: wizard.event.id, ip }),
      seconds: PROPOSAL_RATE_LIMIT_SECONDS,
    });

    if (!free) {
      yield* Effect.logInfo("Proposal refused by the per-IP rate limit", {
        eventId: wizard.event.id,
      });

      return yield* new SubmissionThrottled({ eventSlug: wizard.event.slug });
    }

    return yield* Effect.void;
  }
);

const findOrCreateFacilitator = Effect.fn("Propose.findOrCreateFacilitator")(
  function* findOrCreateFacilitator(options: {
    readonly wizard: Wizard;
    readonly displayName: string;
  }) {
    const facilitators = yield* FacilitatorStore;
    const { event, viewer } = options.wizard;

    if (Option.isSome(viewer)) {
      const found = yield* facilitators.findByUser({
        eventId: event.id,
        userId: viewer.value.id,
      });

      if (Option.isSome(found)) {
        return found.value;
      }
    }

    const slug = yield* uniqueSlug({
      exists: (candidate) =>
        facilitators
          .slugExists({ eventId: event.id, slug: candidate })
          .pipe(
            Effect.catchTag("InvalidStoreInput", () => Effect.succeed(true))
          ),
      fallback: "facilitator",
      title: options.displayName,
    });

    return yield* facilitators.create({
      accreditationType: "none",
      displayName: options.displayName,
      eventId: event.id,
      ident: "",
      isCollective: false,
      organizerId: null,
      slug,
      userId: Option.match(viewer, {
        onNone: () => null,
        onSome: (found) => found.id,
      }),
    });
  }
);

const savePersonalAnswers = Effect.fn("Propose.savePersonalAnswers")(
  function* savePersonalAnswers(options: {
    readonly wizard: Wizard;
    readonly facilitatorId: Parameters<
      FieldStore["Service"]["savePersonalData"]
    >[0]["facilitatorId"];
    readonly personal: PersonalAnswers;
  }) {
    const fields = yield* FieldStore;
    const { wizard } = options;

    const bySlug = new Map(
      wizard.personalFields.map((pair) => [pair.field.slug, pair.field])
    );

    const answers = answeredByPrefix(
      options.personal.answers,
      "personal"
    ).flatMap(
      ([slug, value]): readonly {
        field: OrganizerField;
        value: FieldAnswer;
      }[] => {
        const field = bySlug.get(slug);

        return field === undefined ? [] : [{ field, value }];
      }
    );

    if (answers.length > 0) {
      yield* fields.savePersonalData({
        eventId: wizard.event.id,
        facilitatorId: options.facilitatorId,
        values: answers.map(({ field, value }) => ({
          fieldId: PersonalDataFieldId.make(field.pk),
          value,
        })),
      });
    }

    if (Option.isNone(wizard.viewer)) {
      return;
    }

    const handle = discordAnswer(
      answers.flatMap(({ field, value }) =>
        Predicate.isString(value) ? [{ field, value }] : []
      )
    );

    if (handle === "") {
      return;
    }

    const proposers = yield* ProposerStore;

    const filled = yield* proposers.fillDiscordUsername({
      handle,
      userId: wizard.viewer.value.id,
    });

    if (filled) {
      yield* Effect.logInfo("Proposal filled the proposer's Discord handle", {
        eventId: wizard.event.id,
        userId: wizard.viewer.value.id,
      });
    }
  }
);

const writeProposal = Effect.fn("Propose.writeProposal")(
  function* writeProposal(options: {
    readonly wizard: Wizard;
    readonly categoryId: Wizard["categories"][number]["id"] | null;
    readonly details: DetailsAnswers;
    readonly personal: PersonalAnswers;
    readonly offered: readonly OfferedTime[];
    readonly trackIds: Parameters<
      SessionStore["Service"]["create"]
    >[0]["trackIds"];
  }) {
    const sessions = yield* SessionStore;
    const fields = yield* FieldStore;
    const { details, wizard } = options;
    const { event, viewer } = wizard;

    const facilitatorName =
      publicDisplayName({ name: details.facilitatorName }) ||
      details.facilitatorName;

    const facilitator = yield* findOrCreateFacilitator({
      displayName: facilitatorName,
      wizard,
    });

    const slug = yield* uniqueSlug({
      exists: (candidate) =>
        sessions
          .slugExists({ eventId: event.id, slug: candidate })
          .pipe(
            Effect.catchTag("InvalidStoreInput", () => Effect.succeed(true))
          ),
      fallback: "session",
      title: details.title,
    });

    const sessionId = yield* sessions.create({
      availability: options.offered.flatMap((entry) =>
        Predicate.isTagged(entry.offer, "Part")
          ? [{ day: entry.day, part: entry.offer.part }]
          : []
      ),
      categoryId: options.categoryId,
      contactEmail: options.personal.contactEmail,
      description: details.description,
      duration: normalizeDuration(details.duration),
      eventId: event.id,
      facilitatorIds: [facilitator.id],
      facilitatorName,
      ident: "",
      minAge: details.minAge,
      participantsLimit: details.participantsLimit,
      presenterId: Option.match(viewer, {
        onNone: () => null,
        onSome: (found) => found.id,
      }),
      scheduleConfirmed: false,
      slug,
      status: "pending",
      timeSlotIds: options.offered.flatMap((entry) =>
        Predicate.isTagged(entry.offer, "Slot") ? [entry.offer.slot.id] : []
      ),
      title: details.title,
      trackIds: options.trackIds,
    });

    const sessionFields = new Map(
      (yield* fields.listSessionFields(event.id)).map((field) => [
        field.slug,
        field.id,
      ])
    );

    const values = answeredByPrefix(details.answers, "session").flatMap(
      ([fieldSlug, value]) => {
        const fieldId = sessionFields.get(fieldSlug);

        return fieldId === undefined ? [] : [{ fieldId, value }];
      }
    );

    if (values.length > 0) {
      yield* sessions.saveFieldValues({ sessionId, values });
    }

    yield* savePersonalAnswers({
      facilitatorId: facilitator.id,
      personal: options.personal,
      wizard,
    });

    return { sessionId, slug, title: details.title };
  }
);

export const submitProposal = implement(submitProposalContract, (input) =>
  Effect.gen(function* submitProposalHandler() {
    const wizard = yield* loadWizard(input.eventSlug);

    const category = yield* resolveCategory({
      categoryId: input.categoryId,
      wizard,
    });

    const chosen = yield* requireChosen({ category, wizard });

    const personal = yield* checkPersonal({
      category,
      data: input.personal,
      wizard,
    });

    const offered = yield* checkDays({
      category,
      posted: input.availability,
      wizard,
    });

    const { details, trackIds } = yield* checkDetails({
      category,
      data: input.details,
      wizard,
    });

    yield* throttleAnonymous(wizard);

    const transaction = yield* StoreTransaction;

    const submitted = yield* transaction.atomic(
      writeProposal({
        categoryId: chosen?.id ?? null,
        details,
        offered,
        personal,
        trackIds,
        wizard,
      })
    );

    yield* Effect.logInfo("Proposal submitted", {
      anonymous: Option.isNone(wizard.viewer),
      eventId: wizard.event.id,
      sessionId: submitted.sessionId,
    });

    return submitted;
  })
);
