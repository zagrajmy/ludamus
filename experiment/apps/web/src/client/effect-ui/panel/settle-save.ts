import { FormError } from "@zagrajmy/core/panel/form-error";
import { PanelRefusalReason } from "@zagrajmy/core/panel/refusal-reason";
import { Effect, Option, Predicate, Result, Schema } from "effect";

import type { Translator } from "../../../ui/i18n.js";
import { watchForLeaving } from "../../panel/leaving.js";
import type { Backend } from "../../rpc.js";
import { keepAliveBackend } from "../../rpc.js";
import { leave } from "./leave.js";
import type { Departure } from "./leave.js";

export const BROKEN_SAVE =
  "Something went wrong on our side and your change wasn't saved. Please try again.";

const Refusal = Schema.Struct({ reason: PanelRefusalReason });

const Invalid = Schema.Struct({ errors: Schema.Array(FormError) });

export type Stay = Readonly<{ errors: readonly FormError[] }>;

export type SaveOutcome = Departure;

const settle = (outcome: SaveOutcome) =>
  leave(outcome).pipe(Effect.as<Stay>({ errors: [] }));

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
    missingHref: string;
    missingText: string;
    translator: Translator;
  }>
) => {
  const { listHref, missingHref, missingText, translator } = options;

  if (Predicate.isTagged(failure, "FormInvalid")) {
    return Effect.succeed<Stay>(
      Option.match(Schema.decodeUnknownOption(Invalid)(failure), {
        onNone: () => brokenErrors,
        onSome: ({ errors }) => ({ errors }),
      })
    );
  }

  if (Predicate.isTagged(failure, "NotFound")) {
    return settle({
      href: missingHref,
      notes: [{ level: "error", text: missingText }],
    });
  }

  if (Predicate.isTagged(failure, "PanelAccessDenied")) {
    return Option.match(Schema.decodeUnknownOption(Refusal)(failure), {
      onNone: () => Effect.succeed(brokenErrors),
      onSome: ({ reason }) =>
        settle({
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
    missingHref?: string;
    missingText: string;
    save: Effect.Effect<A, E, Backend>;
    success: (value: A) => SaveOutcome;
    translator: Translator;
  }>
) => {
  const { listHref, missingText, translator } = options;
  const missingHref = options.missingHref ?? listHref;

  return watchForLeaving.pipe(
    Effect.andThen(options.save),
    Effect.provide(keepAliveBackend),
    Effect.result,
    Effect.flatMap(
      Result.match({
        onFailure: (failure) =>
          failureResult(failure, {
            listHref,
            missingHref,
            missingText,
            translator,
          }),
        onSuccess: (value) => settle(options.success(value)),
      })
    ),
    Effect.catchDefect(() => Effect.succeed(brokenErrors))
  );
};
