import { formError } from "@zagrajmy/core/panel/form-error";
import { FormInvalid } from "@zagrajmy/core/panel/form-invalid";
import {
  copySpaceToEventHandler,
  createSpaceHandler,
  duplicateSpaceHandler,
  reorderSpacesHandler,
  updateSpaceHandler,
} from "@zagrajmy/core/panel/venues";
import { Effect, Option, Predicate, Schema } from "effect";

import { UnreadableFormBody, postedFormData } from "../../form-body.js";
import type { RequestContext } from "../../request-context.js";
import type { Routed } from "../../routed.js";
import { isCrossSite, redirect, refusedRedirect } from "./actions.js";
import { providePanelServices } from "./context.js";
import { routePanel } from "./router.js";
import { PostedSpaceForm } from "./venues.js";

const VENUE_FORM =
  /^\/panel\/event\/(?<slug>[^/]+)\/venues\/(?:(?<space>\d+)\/)?(?<verb>create|edit|do\/copy|do\/duplicate|do\/reorder)$/u;

const venueRequestOf = (pathname: string) => {
  const groups = VENUE_FORM.exec(pathname)?.groups;

  if (groups === undefined) {
    return Option.none();
  }

  const { slug = "", space, verb = "" } = groups;

  const needsSpace =
    verb === "edit" || verb === "do/copy" || verb === "do/duplicate";

  const refusesSpace = verb === "do/reorder";

  if (
    (needsSpace && space === undefined) ||
    (refusesSpace && space !== undefined)
  ) {
    return Option.none();
  }

  return Option.some({
    eventSlug: decodeURIComponent(slug),
    spaceId: space === undefined ? null : Number(space),
    verb,
  });
};

export const isVenueActionPath = (pathname: string) =>
  Option.isSome(venueRequestOf(pathname));

const field = (form: FormData, name: string) => {
  const value = form.get(name);

  return Predicate.isString(value) ? value : "";
};

const ReorderBody = Schema.Struct({
  parent_pk: Schema.NullOr(Schema.Int),
  space_ids: Schema.Array(Schema.Int),
});

const json = (
  body: Readonly<Record<string, string | boolean>>,
  status: number
) => Response.json(body, { status });

const respondToReorder = Effect.fn("VenueActions.reorder")(
  function* respondToReorder(context: RequestContext, eventSlug: string) {
    const body = yield* Effect.tryPromise({
      catch: (cause) => new UnreadableFormBody({ cause }),
      try: () => context.request.json(),
    }).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(ReorderBody)),
      Effect.option
    );

    if (Option.isNone(body)) {
      return json({ error: "Invalid space_ids" }, 400);
    }

    return yield* reorderSpacesHandler({
      eventSlug,
      parentId: body.value.parent_pk,
      spaceIds: body.value.space_ids,
    }).pipe(
      Effect.as(json({ success: true }, 200)),
      Effect.catchTags({
        NotFound: () => Effect.succeed(json({ error: "Event not found" }, 404)),
        PanelAccessDenied: () =>
          Effect.succeed(json({ error: "Permission denied" }, 403)),
      }),
      providePanelServices(context)
    );
  }
);

const REQUIRED = "This field is required.";

const INVALID_CHOICE =
  "Select a valid choice. %(value)s is not one of the available choices.";

const spaceFieldsOf = (form: FormData) => ({
  capacity: field(form, "capacity"),
  description: field(form, "description"),
  location: field(form, "location"),
  name: field(form, "name"),
});

const copyTargetOf = (raw: string): Effect.Effect<number, FormInvalid> => {
  if (raw === "") {
    return Effect.fail(
      new FormInvalid({ errors: [formError("target_event", REQUIRED)] })
    );
  }

  return /^\d+$/u.test(raw)
    ? Effect.succeed(Number(raw))
    : Effect.fail(
        new FormInvalid({
          errors: [formError("target_event", INVALID_CHOICE, { value: raw })],
        })
      );
};

const submitted = Effect.fn("VenueActions.submit")(function* submitted(
  context: RequestContext,
  request: Readonly<{
    eventSlug: string;
    form: FormData;
    spaceId: number | null;
    verb: string;
  }>
) {
  const { t } = context.translator;
  const { eventSlug, form, spaceId, verb } = request;
  const fields = { ...spaceFieldsOf(form), eventSlug };

  if (verb === "create") {
    return yield* createSpaceHandler({ ...fields, parentId: spaceId }).pipe(
      Effect.as(t("Space created successfully."))
    );
  }

  if (verb === "edit") {
    return yield* updateSpaceHandler({
      ...fields,
      parent: field(form, "parent"),
      spaceId: spaceId ?? 0,
    }).pipe(Effect.as(t("Space updated successfully.")));
  }

  if (verb === "do/duplicate") {
    return yield* duplicateSpaceHandler({
      eventSlug,
      spaceId: spaceId ?? 0,
    }).pipe(Effect.as(t("Space duplicated successfully.")));
  }

  const target = field(form, "target_event");

  const copied = yield* copyTargetOf(target).pipe(
    Effect.flatMap((targetEventId) =>
      copySpaceToEventHandler({
        eventSlug,
        spaceId: spaceId ?? 0,
        targetEventId,
      })
    ),
    Effect.catchTag("NotFound", (missing) =>
      Effect.fail(
        missing.entity === "Event" && missing.key === target
          ? new FormInvalid({
              errors: [
                formError("target_event", INVALID_CHOICE, { value: target }),
              ],
            })
          : missing
      )
    )
  );

  return t("Space copied to %(event)s successfully.", {
    event: copied.eventName,
  });
});

const postedOf = (
  form: FormData,
  options: Readonly<{ errors: FormInvalid["errors"]; verb: string }>
): PostedSpaceForm => ({
  errors: options.errors,
  target: field(form, "target_event"),
  values:
    options.verb === "edit"
      ? { ...spaceFieldsOf(form), parent: field(form, "parent") }
      : spaceFieldsOf(form),
});

const formAgain = (context: RequestContext, posted: PostedSpaceForm) =>
  routePanel({
    ...context,
    url: new URL(`${context.url.pathname}/`, context.url),
  }).pipe(Effect.provideService(PostedSpaceForm, Option.some(posted)));

export const respondToVenueAction = Effect.fn("VenueActions.respond")(
  function* respondToVenueAction(context: RequestContext) {
    if (isCrossSite(context.request)) {
      return new Response(null, { status: 403 });
    }

    const requested = venueRequestOf(context.url.pathname);

    if (Option.isNone(requested)) {
      return new Response(null, { status: 404 });
    }

    const request = requested.value;

    if (request.verb === "do/reorder") {
      return yield* respondToReorder(context, request.eventSlug);
    }

    const { t } = context.translator;
    const list = `/panel/event/${request.eventSlug}/venues/`;
    const back = context.url.pathname;
    const form = yield* postedFormData(context.request);

    return yield* submitted(context, { ...request, form }).pipe(
      Effect.map((text): Response | Routed =>
        redirect(list, [{ level: "success", text }])
      ),
      Effect.catchTags({
        FormInvalid: (invalid) =>
          formAgain(
            context,
            postedOf(form, { errors: invalid.errors, verb: request.verb })
          ),
        NotFound: (missing) =>
          Effect.succeed(
            redirect(list, [
              {
                level: "error",
                text:
                  missing.entity === "Event" && request.verb === "do/copy"
                    ? t("Event not found.")
                    : t("Space not found."),
              },
            ])
          ),
        PanelAccessDenied: (denied) =>
          Effect.succeed(refusedRedirect({ back, reason: denied.reason, t })),
      }),
      providePanelServices(context)
    );
  }
);
