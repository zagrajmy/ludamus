import { FormError, PanelRefusalReason } from "@zagrajmy/core/contracts";
import { Effect, Option, Predicate, Result, Schema } from "effect";

import type { Translator } from "../../../ui/i18n.js";
import {
  isLeaving,
  watchForLeaving,
  writeFlashCookie,
} from "../../panel/leaving.js";
import type { FlashNote } from "../../panel/leaving.js";
import type { Backend } from "../../rpc.js";
import { keepAliveBackend } from "../../rpc.js";

export const BROKEN_SAVE =
  "Something went wrong on our side and your change wasn't saved. Please try again.";

const Refusal = Schema.Struct({ reason: PanelRefusalReason });

const Invalid = Schema.Struct({ errors: Schema.Array(FormError) });

export type Stay = Readonly<{ errors: readonly FormError[] }>;

export type SaveOutcome = Readonly<{
  href: string;
  notes: readonly FlashNote[];
}>;

const leave = (outcome: SaveOutcome) =>
  writeFlashCookie(outcome.notes).pipe(
    Effect.andThen(
      Effect.suspend(() =>
        isLeaving()
          ? Effect.void
          : Effect.sync(() => {
              window.location.assign(outcome.href);
            })
      )
    ),
    Effect.as<Stay>({ errors: [] })
  );

const refusalText = (reason: PanelRefusalReason, translator: Translator) =>
  reason === "read_only"
    ? translator.t("Your role can read the panel, but not make changes here.")
    : translator.t("You don't have permission to access the backoffice panel.");

const brokenErrors: Stay = {
  errors: [{ field: "", msgid: BROKEN_SAVE, vars: {} }],
};

const failureResult = (
  failure: Readonly<{ _tag: string }>,
  options: Readonly<{
    listHref: string;
    missingText: string;
    translator: Translator;
  }>
) => {
  const { listHref, missingText, translator } = options;

  if (Predicate.isTagged(failure, "FormInvalid")) {
    return Effect.succeed<Stay>(
      Option.match(Schema.decodeUnknownOption(Invalid)(failure), {
        onNone: () => brokenErrors,
        onSome: ({ errors }) => ({ errors }),
      })
    );
  }

  if (Predicate.isTagged(failure, "NotFound")) {
    return leave({
      href: listHref,
      notes: [{ level: "error", text: missingText }],
    });
  }

  if (Predicate.isTagged(failure, "PanelAccessDenied")) {
    return Option.match(Schema.decodeUnknownOption(Refusal)(failure), {
      onNone: () => Effect.succeed(brokenErrors),
      onSome: ({ reason }) =>
        leave({
          href: listHref,
          notes: [{ level: "error", text: refusalText(reason, translator) }],
        }),
    });
  }

  return Effect.succeed(brokenErrors);
};

export const settleSave = <A, E extends Readonly<{ _tag: string }>>(
  options: Readonly<{
    listHref: string;
    missingText: string;
    save: Effect.Effect<A, E, Backend>;
    success: (value: A) => SaveOutcome;
    translator: Translator;
  }>
) => {
  const { listHref, missingText, translator } = options;

  return watchForLeaving.pipe(
    Effect.andThen(options.save),
    Effect.provide(keepAliveBackend),
    Effect.result,
    Effect.flatMap(
      Result.match({
        onFailure: (failure) =>
          failureResult(failure, { listHref, missingText, translator }),
        onSuccess: (value) => leave(options.success(value)),
      })
    ),
    Effect.catchDefect(() => Effect.succeed(brokenErrors))
  );
};
