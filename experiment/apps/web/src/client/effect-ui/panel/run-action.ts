import { FormError } from "@zagrajmy/core/panel/form-error";
import { PanelRefusalReason } from "@zagrajmy/core/panel/refusal-reason";
import { Effect, Match, Option, Predicate, Result, Schema } from "effect";

import type { Translator } from "../../../ui/i18n.js";
import {
  isLeaving,
  watchForLeaving,
  writeFlashCookie,
} from "../../panel/leaving.js";
import type { FlashNote } from "../../panel/leaving.js";
import { Backend, keepAliveBackend } from "../../rpc.js";
import type {
  PanelActionKind,
  PanelActionRequest,
  SessionStatus,
} from "./action-request.js";

const BROKEN_SAVE =
  "Something went wrong on our side and your change wasn't saved. Please try again.";

const Refusal = Schema.Struct({ reason: PanelRefusalReason });

const Counts = Schema.Struct({ deleted: Schema.Int, live: Schema.Int });

const Invalid = Schema.Struct({ errors: Schema.Array(FormError) });

type Outcome = Readonly<{ href: string; notes: readonly FlashNote[] }>;

type Tagged = Readonly<{ _tag: string }>;

const panelPath = (eventSlug: string, section: string) =>
  `/panel/event/${eventSlug}/${section}/`;

const listSections: Readonly<Record<PanelActionKind, string>> = {
  "change-status": "proposals",
  "delete-category": "cfp",
  "delete-facilitator": "facilitators",
  "delete-proposal": "proposals",
  "delete-space": "venues",
  "delete-track": "tracks",
  "duplicate-space": "venues",
  "restore-facilitator": "facilitators",
  "restore-proposal": "proposals",
};

const returnsToList = new Set<PanelActionKind>([
  "delete-category",
  "delete-proposal",
  "delete-space",
  "delete-track",
  "duplicate-space",
  "restore-proposal",
]);

const listOf = (request: PanelActionRequest) =>
  panelPath(request.eventSlug, listSections[request.kind]);

const backOf = (request: PanelActionRequest) =>
  returnsToList.has(request.kind) ? listOf(request) : request.next;

const statusMessages: Readonly<Record<typeof SessionStatus.Type, string>> = {
  accepted: "Proposal accepted.",
  on_hold: "Proposal put on hold.",
  pending: "Proposal moved back to pending.",
  rejected: "Proposal rejected.",
};

const successTexts: Readonly<Record<PanelActionKind, string>> = {
  "change-status": "Proposal moved back to pending.",
  "delete-category": "Category deleted successfully.",
  "delete-facilitator": "Facilitator deleted.",
  "delete-proposal": "Proposal deleted.",
  "delete-space": "Space deleted successfully.",
  "delete-track": "Track deleted.",
  "duplicate-space": "Space duplicated successfully.",
  "restore-facilitator": "Facilitator restored.",
  "restore-proposal": "Proposal restored.",
};

const successText = (request: PanelActionRequest, translator: Translator) =>
  translator.t(
    request.kind === "change-status" && request.status !== null
      ? statusMessages[request.status]
      : successTexts[request.kind]
  );

const missingTexts: Readonly<Record<PanelActionKind, string>> = {
  "change-status": "Proposal not found.",
  "delete-category": "Category not found.",
  "delete-facilitator": "Facilitator not found.",
  "delete-proposal": "Proposal not found.",
  "delete-space": "Space not found.",
  "delete-track": "Track not found.",
  "duplicate-space": "Space not found.",
  "restore-facilitator": "Facilitator not found.",
  "restore-proposal": "Proposal not found.",
};

const missingText = (request: PanelActionRequest, translator: Translator) =>
  translator.t(missingTexts[request.kind]);

const refusalText = (reason: PanelRefusalReason, translator: Translator) =>
  reason === "read_only"
    ? translator.t("Your role can read the panel, but not make changes here.")
    : translator.t("You don't have permission to access the backoffice panel.");

const sessionsConflict = (
  counts: typeof Counts.Type,
  translator: Translator
) => {
  const total = counts.live + counts.deleted;

  return counts.deleted === 0
    ? translator.n(
        "This facilitator is named on {count} session. Remove them from it before deleting.",
        "This facilitator is named on {count} sessions. Remove them from those before deleting.",
        total,
        { count: total }
      )
    : translator.n(
        "This facilitator is named on {count} session, {deleted} of them deleted. Remove them from all of these first — the deleted ones are in the {bin_link}.",
        "This facilitator is named on {count} sessions, {deleted} of them deleted. Remove them from all of these first — the deleted ones are in the {bin_link}.",
        total,
        {
          bin_link: translator.t("proposal bin"),
          count: total,
          deleted: counts.deleted,
        }
      );
};

const failed = (href: string, ...texts: readonly string[]): Outcome => ({
  href,
  notes: texts.map((text) => ({ level: "error", text })),
});

const failureOutcome = (
  failure: Tagged,
  options: Readonly<{ request: PanelActionRequest; translator: Translator }>
): Outcome => {
  const { request, translator } = options;
  const back = backOf(request);
  const broken = failed(back, translator.t(BROKEN_SAVE));

  if (Predicate.isTagged(failure, "NotFound")) {
    return failed(listOf(request), missingText(request, translator));
  }

  if (Predicate.isTagged(failure, "FacilitatorHasSessions")) {
    return Option.match(Schema.decodeUnknownOption(Counts)(failure), {
      onNone: () => broken,
      onSome: (counts) => failed(back, sessionsConflict(counts, translator)),
    });
  }

  if (Predicate.isTagged(failure, "PanelAccessDenied")) {
    return Option.match(Schema.decodeUnknownOption(Refusal)(failure), {
      onNone: () => broken,
      onSome: ({ reason }) => failed(back, refusalText(reason, translator)),
    });
  }

  if (Predicate.isTagged(failure, "ProposalScheduled")) {
    return failed(
      back,
      translator.t(
        "This session is scheduled and can only be accepted. Remove it from the timetable to change its status."
      )
    );
  }

  if (Predicate.isTagged(failure, "FormInvalid")) {
    return Option.match(Schema.decodeUnknownOption(Invalid)(failure), {
      onNone: () => broken,
      onSome: ({ errors }) =>
        failed(
          back,
          ...errors.map((error) => translator.t(error.msgid, error.vars))
        ),
    });
  }

  return broken;
};

const perform = (request: PanelActionRequest) =>
  Effect.gen(function* performOnServer() {
    yield* watchForLeaving;
    const backend = yield* Backend;
    const { eventSlug, target } = request;
    const proposalId = Number(target);

    return yield* Match.value(request.kind).pipe(
      Match.when("change-status", () =>
        backend.changeProposalStatus({
          eventSlug,
          proposalId,
          status: request.status ?? "pending",
        })
      ),
      Match.when("delete-category", () =>
        backend.deleteCategory({ categorySlug: target, eventSlug })
      ),
      Match.when("delete-facilitator", () =>
        backend.deleteFacilitator({ eventSlug, facilitatorSlug: target })
      ),
      Match.when("delete-proposal", () =>
        backend.deleteProposal({ eventSlug, proposalId })
      ),
      Match.when("delete-space", () =>
        backend.deleteSpace({ eventSlug, spaceId: proposalId })
      ),
      Match.when("delete-track", () =>
        backend.deleteTrack({ eventSlug, trackSlug: target })
      ),
      Match.when("duplicate-space", () =>
        backend.duplicateSpace({ eventSlug, spaceId: proposalId })
      ),
      Match.when("restore-facilitator", () =>
        backend.restoreFacilitator({ eventSlug, facilitatorSlug: target })
      ),
      Match.when("restore-proposal", () =>
        backend.restoreProposal({ eventSlug, proposalId })
      ),
      Match.exhaustive
    );
  }).pipe(Effect.provide(keepAliveBackend));

export const runPanelAction = (
  options: Readonly<{ request: PanelActionRequest; translator: Translator }>
) =>
  perform(options.request).pipe(
    Effect.result,
    Effect.map(
      Result.match({
        onFailure: (failure): Outcome => failureOutcome(failure, options),
        onSuccess: (): Outcome => ({
          href: options.request.next,
          notes: [
            {
              level: "success",
              text: successText(options.request, options.translator),
            },
          ],
        }),
      })
    ),
    Effect.catchDefect(() =>
      Effect.succeed(
        failed(backOf(options.request), options.translator.t(BROKEN_SAVE))
      )
    ),
    Effect.flatMap((outcome) =>
      writeFlashCookie(outcome.notes).pipe(Effect.as(outcome.href))
    ),
    Effect.flatMap((href) =>
      isLeaving()
        ? Effect.void
        : Effect.sync(() => {
            window.location.assign(href);
          })
    )
  );
