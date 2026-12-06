import type { FormErrors, ProposeStep } from "@zagrajmy/core/contracts";
import { Data, Effect } from "effect";

import type { PostedForm } from "../../propose/model.js";
import { Backend } from "../../rpc.js";
import type { SubmitRefusal } from "./message.js";

export type SubmitOutcome = Data.TaggedEnum<{
  Refused: {
    readonly errors: FormErrors;
    readonly reason: SubmitRefusal;
    readonly step: ProposeStep | null;
  };
  Submitted: { readonly title: string };
}>;

const Outcome = Data.taggedEnum<SubmitOutcome>();

const refused = (reason: SubmitRefusal) =>
  Outcome.Refused({ errors: {}, reason, step: null });

export const submitProposal = (
  input: Readonly<{
    availability: readonly string[];
    categoryId: number | null;
    details: PostedForm;
    eventSlug: string;
    personal: PostedForm | null;
  }>
) =>
  Effect.gen(function* submitOnServer() {
    const backend = yield* Backend;

    const submitted = yield* backend.submitProposal({
      availability: input.availability,
      categoryId: input.categoryId,
      details: input.details,
      eventSlug: input.eventSlug,
      personal: input.personal,
    });

    return Outcome.Submitted({ title: submitted.title });
  }).pipe(
    Effect.provide(Backend.layer),
    Effect.catchTags({
      AnonymousProposalsDisabled: () => Effect.succeed(refused("SignIn")),
      CategoryRequired: () => Effect.succeed(refused("CategoryRequired")),
      NotFound: () => Effect.succeed(refused("NotFound")),
      ProposalInvalid: (invalid) =>
        Effect.succeed(
          Outcome.Refused({
            errors: invalid.errors,
            reason: "Invalid",
            step: invalid.step,
          })
        ),
      ProposalsClosed: (closed) =>
        Effect.succeed(
          refused(closed.eventIsOpen ? "ClosedOpenEvent" : "ClosedHiddenEvent")
        ),
      SubmissionThrottled: () => Effect.succeed(refused("Throttled")),
    })
  );
