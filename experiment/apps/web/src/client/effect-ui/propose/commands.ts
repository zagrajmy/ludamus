import { Effect, Predicate, Schema, Stream } from "effect";
import { Command, Component, Mount } from "effect/ui";

import { writeFlashCookie } from "../../panel/leaving.js";
import {
  PROPOSE_CATEGORY_HEADER,
  StepResponse,
  stepPath,
} from "../../propose/flags.js";
import { PostedForm } from "../../propose/model.js";
import { ProposeMessage, SnapshotIntent } from "./message.js";
import type { SubmitRefusal } from "./message.js";

export const DETAILS_FORM_ID = "propose-details-form";

export const STEP_FORM_ID = "propose-step-form";

const toFormData = (posted: PostedForm) => {
  const body = new FormData();

  for (const [name, values] of Object.entries(posted)) {
    for (const value of values) {
      body.append(name, value);
    }
  }

  return body;
};

const decodeResponse = Schema.decodeUnknownEffect(StepResponse);

const leave = (href: string) =>
  Effect.sync(() => {
    window.location.assign(href);
  }).pipe(Effect.as(ProposeMessage.CompletedNavigation()));

export const PostStep = Command.make(
  "PostStep",
  {
    args: {
      categoryId: Schema.NullOr(Schema.Int),
      data: PostedForm,
      eventSlug: Schema.String,
      step: Schema.Literals(["personal", "category", "days", "details"]),
    },
  },
  ({ categoryId, data, eventSlug, step }) =>
    Effect.gen(function* postStep() {
      const response = yield* Effect.tryPromise(
        async () =>
          await fetch(stepPath({ eventSlug, step }), {
            body: toFormData(data),
            credentials: "same-origin",
            headers:
              categoryId === null
                ? {}
                : { [PROPOSE_CATEGORY_HEADER]: String(categoryId) },
            method: "POST",
          })
      );

      const payload = yield* Effect.tryPromise(async () => {
        const body: unknown = await response.json();

        return body;
      });

      const outcome = yield* decodeResponse(payload);

      return yield* StepResponse.match(outcome, {
        Accepted: (accepted) =>
          Effect.succeed(
            ProposeMessage.AcceptedStep({
              accepted: accepted.step,
              data,
              descriptionHtml: accepted.descriptionHtml,
              step,
            })
          ),
        Redirected: (redirected) => leave(redirected.location),
        Rejected: (rejected) =>
          Effect.succeed(
            ProposeMessage.RejectedStep({ errors: rejected.errors })
          ),
      });
    }).pipe(
      Effect.catchCause(() => Effect.succeed(ProposeMessage.FailedRequest()))
    )
);

const readForm = (formId: string): PostedForm => {
  const form = document.querySelector(`#${formId}`);

  if (!(form instanceof HTMLFormElement)) {
    return {};
  }

  const posted: Record<string, string[]> = {};

  for (const [name, value] of new FormData(form)) {
    if (Predicate.isString(value)) {
      posted[name] = [...(posted[name] ?? []), value];
    }
  }

  return posted;
};

export const ReadFormSnapshot = Command.make(
  "ReadFormSnapshot",
  { args: { formId: Schema.String, intent: SnapshotIntent } },
  ({ formId, intent }) =>
    Effect.sync(() =>
      ProposeMessage.ReadForm({ data: readForm(formId), intent })
    )
);

export const LoadWithFlash = Command.make(
  "LoadWithFlash",
  {
    args: {
      href: Schema.String,
      level: Schema.Literals(["error", "success"]),
      text: Schema.String,
    },
  },
  ({ href, level, text }) =>
    writeFlashCookie([{ level, text }]).pipe(Effect.andThen(leave(href)))
);

export const LoadHref = Command.make(
  "LoadHref",
  { args: { href: Schema.String } },
  ({ href }) => leave(href)
);

const refused = (reason: SubmitRefusal) =>
  ProposeMessage.FailedSubmitProposal({ errors: {}, reason, step: null });

export const SubmitProposal = Command.make(
  "SubmitProposal",
  {
    args: {
      availability: Schema.Array(Schema.String),
      categoryId: Schema.NullOr(Schema.Int),
      details: PostedForm,
      eventSlug: Schema.String,
      personal: Schema.NullOr(PostedForm),
      successText: Schema.String,
    },
  },
  (input) =>
    Effect.gen(function* submitOnServer() {
      const { submitProposal } = yield* Effect.promise(
        async () => await import("./submit.js")
      );

      const outcome = yield* submitProposal(input);

      if (Predicate.isTagged(outcome, "Submitted")) {
        yield* writeFlashCookie([
          {
            level: "success",
            text: input.successText.replace("{}", outcome.title),
          },
        ]);

        return yield* leave(`/event/${encodeURIComponent(input.eventSlug)}/`);
      }

      return outcome.reason === "Invalid"
        ? ProposeMessage.FailedSubmitProposal({
            errors: outcome.errors,
            reason: "Invalid",
            step: outcome.step,
          })
        : refused(outcome.reason);
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("submitProposal failed", cause).pipe(
          Effect.as(refused("Unknown"))
        )
      )
    )
);

export const EnhanceWriteIn = Mount.make(
  "EnhanceWriteIn",
  { args: { name: Schema.String } },
  (element: HTMLElement) =>
    Effect.tryPromise(
      async () => await import("../../propose/write-in-chips.js")
    ).pipe(
      Effect.flatMap((module) =>
        Effect.sync(() => {
          const input = element.querySelector("input[data-write-in-chips]");

          if (input instanceof HTMLInputElement) {
            module.enhanceWriteIn(input);
          }
        })
      ),
      Effect.as(true),
      Effect.orElseSucceed(() => false)
    )
);

export const RichHtml = Mount.make(
  "RichHtml",
  { args: { html: Schema.String } },
  (element: HTMLElement, _args, changes) =>
    Stream.runForEach(changes, ({ html }) =>
      Effect.sync(() => {
        if (element.innerHTML !== html) {
          element.innerHTML = html;
        }
      })
    ).pipe(Effect.as(Component.noop))
);
