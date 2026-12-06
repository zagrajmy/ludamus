import { PanelRefusalReason } from "@zagrajmy/core/panel/refusal-reason";
import { Effect, Option, Predicate, Result, Schema } from "effect";

import type { Translator } from "../../../ui/i18n.js";
import {
  isLeaving,
  watchForLeaving,
  writeFlashCookie,
} from "../../panel/leaving.js";
import type { FlashNote } from "../../panel/leaving.js";
import type { SessionStatusValue } from "../../panel/schemas.js";
import { Backend, keepAliveBackend } from "../../rpc.js";
import { selectedIds } from "../kit/bulk.js";

const BROKEN_SAVE =
  "Something went wrong on our side and your change wasn't saved. Please try again.";

const Refusal = Schema.Struct({ reason: PanelRefusalReason });

type Outcome = Readonly<{
  applied: number;
  missing: number;
  scheduled: number;
}>;

const countNote = (
  options: Readonly<{
    count: number;
    level: FlashNote["level"];
    one: string;
    other: string;
    translator: Translator;
  }>
): readonly FlashNote[] =>
  options.count > 0
    ? [
        {
          level: options.level,
          text: options.translator.n(
            options.one,
            options.other,
            options.count,
            {
              count: options.count,
            }
          ),
        },
      ]
    : [];

const bulkNotes = (outcome: Outcome, translator: Translator) => [
  ...countNote({
    count: outcome.applied,
    level: "success",
    one: "%(count)d proposal updated.",
    other: "%(count)d proposals updated.",
    translator,
  }),
  ...countNote({
    count: outcome.scheduled,
    level: "warning",
    one: "%(count)d scheduled proposal was skipped; remove it from the timetable to change its status.",
    other:
      "%(count)d scheduled proposals were skipped; remove them from the timetable to change their status.",
    translator,
  }),
  ...countNote({
    count: outcome.missing,
    level: "error",
    one: "%(count)d proposal could not be found.",
    other: "%(count)d proposals could not be found.",
    translator,
  }),
];

const refusalText = (reason: PanelRefusalReason, translator: Translator) =>
  reason === "read_only"
    ? translator.t("Your role can read the panel, but not make changes here.")
    : translator.t("You don't have permission to access the backoffice panel.");

const failureNotes = (
  failure: Readonly<{ _tag: string }>,
  translator: Translator
): readonly FlashNote[] => {
  if (Predicate.isTagged(failure, "NotFound")) {
    return [{ level: "error", text: translator.t("Proposal not found.") }];
  }

  if (Predicate.isTagged(failure, "PanelAccessDenied")) {
    return Option.match(Schema.decodeUnknownOption(Refusal)(failure), {
      onNone: () => [{ level: "error", text: translator.t(BROKEN_SAVE) }],
      onSome: ({ reason }) => [
        { level: "error", text: refusalText(reason, translator) },
      ],
    });
  }

  return Predicate.isTagged(failure, "ProposalScheduled") ||
    Predicate.isTagged(failure, "FormInvalid")
    ? []
    : [{ level: "error", text: translator.t(BROKEN_SAVE) }];
};

export const bulkChangeStatus = (
  options: Readonly<{
    eventSlug: string;
    reloadHref: string;
    status: SessionStatusValue;
    translator: Translator;
  }>
) =>
  Effect.gen(function* bulkOnServer() {
    yield* watchForLeaving;
    const proposalIds = yield* selectedIds;
    const backend = yield* Backend;

    return yield* backend.bulkChangeProposalStatus({
      eventSlug: options.eventSlug,
      proposalIds,
      status: options.status,
    });
  }).pipe(
    Effect.provide(keepAliveBackend),
    Effect.result,
    Effect.map(
      Result.match({
        onFailure: (failure) => failureNotes(failure, options.translator),
        onSuccess: (outcome) => bulkNotes(outcome, options.translator),
      })
    ),
    Effect.catchDefect(() =>
      Effect.succeed<readonly FlashNote[]>([
        { level: "error", text: options.translator.t(BROKEN_SAVE) },
      ])
    ),
    Effect.flatMap(writeFlashCookie),
    Effect.andThen(
      Effect.suspend(() =>
        isLeaving()
          ? Effect.void
          : Effect.sync(() => {
              window.location.assign(options.reloadHref);
            })
      )
    )
  );
