import { PanelRefusalReason } from "@zagrajmy/core/contracts";
import { Effect, Option, Predicate, Result, Schema } from "effect";

import type { Translator } from "../../../ui/i18n.js";
import {
  isLeaving,
  watchForLeaving,
  writeFlashCookie,
} from "../../panel/leaving.js";
import type { FlashNote } from "../../panel/leaving.js";
import { Backend, keepAliveBackend } from "../../rpc.js";

const BROKEN_SAVE =
  "Something went wrong on our side and your change wasn't saved. Please try again.";

const Refusal = Schema.Struct({ reason: PanelRefusalReason });

const Counts = Schema.Struct({ deleted: Schema.Int, live: Schema.Int });

type Outcome = Readonly<{ href: string; notes: readonly FlashNote[] }>;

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

const failed = (href: string, text: string): Outcome => ({
  href,
  notes: [{ level: "error", text }],
});

type Tagged = Readonly<{ _tag: string }>;

const failureOutcome = (
  failure: Tagged,
  options: Readonly<{ listHref: string; next: string; translator: Translator }>
): Outcome => {
  const { listHref, next, translator } = options;
  const broken = failed(next, translator.t(BROKEN_SAVE));

  if (Predicate.isTagged(failure, "NotFound")) {
    return failed(listHref, translator.t("Facilitator not found."));
  }

  if (Predicate.isTagged(failure, "FacilitatorHasSessions")) {
    return Option.match(Schema.decodeUnknownOption(Counts)(failure), {
      onNone: () => broken,
      onSome: (counts) => failed(next, sessionsConflict(counts, translator)),
    });
  }

  if (Predicate.isTagged(failure, "PanelAccessDenied")) {
    return Option.match(Schema.decodeUnknownOption(Refusal)(failure), {
      onNone: () => broken,
      onSome: ({ reason }) => failed(next, refusalText(reason, translator)),
    });
  }

  return broken;
};

export const deleteFacilitator = (
  options: Readonly<{
    eventSlug: string;
    facilitatorSlug: string;
    next: string;
    translator: Translator;
  }>
) =>
  Effect.gen(function* deleteFacilitatorOnServer() {
    yield* watchForLeaving;
    const backend = yield* Backend;

    return yield* backend.deleteFacilitator({
      eventSlug: options.eventSlug,
      facilitatorSlug: options.facilitatorSlug,
    });
  }).pipe(
    Effect.provide(keepAliveBackend),
    Effect.result,
    Effect.map(
      Result.match({
        onFailure: (failure): Outcome =>
          failureOutcome(failure, {
            listHref: `/panel/event/${options.eventSlug}/facilitators/`,
            next: options.next,
            translator: options.translator,
          }),
        onSuccess: (): Outcome => ({
          href: options.next,
          notes: [
            {
              level: "success",
              text: options.translator.t("Facilitator deleted."),
            },
          ],
        }),
      })
    ),
    Effect.catchDefect(() =>
      Effect.succeed(failed(options.next, options.translator.t(BROKEN_SAVE)))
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
