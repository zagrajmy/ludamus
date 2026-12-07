import {
  createCategoryHandler,
  updateCategoryHandler,
} from "@zagrajmy/core/panel/categories";
import { Effect, Option, Predicate } from "effect";

import { postedFormData } from "../../form-body.js";
import type { RequestContext } from "../../request-context.js";
import type { Routed } from "../../routed.js";
import { isCrossSite, redirect, refusedRedirect } from "./actions.js";
import type { PostedCategoryForm } from "./cfp.js";
import { PostedCategoryForm as PostedCategory } from "./cfp.js";
import { providePanelServices } from "./context.js";
import { routePanel } from "./router.js";

const CATEGORY_FORM =
  /^\/panel\/event\/(?<event>[^/]+)\/cfp\/(?<category>[^/]+)$/u;

const reserved = new Set(["personal-data", "session-fields", "time-slots"]);

const categoryRequestOf = (pathname: string) => {
  const groups = CATEGORY_FORM.exec(pathname)?.groups;
  const category = decodeURIComponent(groups?.category ?? "");

  return groups === undefined || reserved.has(category)
    ? Option.none()
    : Option.some({
        categorySlug: category,
        eventSlug: decodeURIComponent(groups.event ?? ""),
      });
};

export const isCategoryActionPath = (pathname: string) =>
  Option.isSome(categoryRequestOf(pathname));

const field = (form: FormData, name: string) => {
  const value = form.get(name);

  return Predicate.isString(value) ? value : "";
};

const settingsOf = (form: FormData) => ({
  asksAvailability: form.has("asks_availability"),
  description: field(form, "description"),
  endTime: field(form, "end_time"),
  maxParticipantsLimit: field(form, "max_participants_limit"),
  minParticipantsLimit: field(form, "min_participants_limit"),
  name: field(form, "name"),
  startTime: field(form, "start_time"),
});

const submitted = Effect.fn("CategoryActions.submit")(function* submitted(
  context: RequestContext,
  request: Readonly<{
    categorySlug: string;
    eventSlug: string;
    form: FormData;
  }>
) {
  const { t } = context.translator;
  const { categorySlug, eventSlug, form } = request;
  const list = `/panel/event/${eventSlug}/cfp/`;

  if (categorySlug === "create") {
    const created = yield* createCategoryHandler({
      eventSlug,
      name: field(form, "name"),
    });

    const next =
      field(form, "action") === "create_and_configure"
        ? `${list}${created.slug}/`
        : list;

    return redirect(next, [
      { level: "success", text: t("Category created successfully.") },
    ]);
  }

  yield* updateCategoryHandler({
    ...settingsOf(form),
    categorySlug,
    eventSlug,
  });

  return redirect(list, [
    { level: "success", text: t("Category updated successfully.") },
  ]);
});

const formAgain = (context: RequestContext, posted: PostedCategoryForm) =>
  routePanel({
    ...context,
    url: new URL(`${context.url.pathname}/`, context.url),
  }).pipe(Effect.provideService(PostedCategory, Option.some(posted)));

export const respondToCategoryAction = Effect.fn("CategoryActions.respond")(
  function* respondToCategoryAction(context: RequestContext) {
    if (isCrossSite(context.request)) {
      return new Response(null, { status: 403 });
    }

    const requested = categoryRequestOf(context.url.pathname);

    if (Option.isNone(requested)) {
      return new Response(null, { status: 404 });
    }

    const { t } = context.translator;
    const request = requested.value;
    const list = `/panel/event/${request.eventSlug}/cfp/`;
    const back = context.url.pathname;
    const form = yield* postedFormData(context.request);

    return yield* submitted(context, { ...request, form }).pipe(
      Effect.map((response): Response | Routed => response),
      Effect.catchTags({
        FormInvalid: (invalid) =>
          formAgain(context, {
            errors: invalid.errors,
            values:
              request.categorySlug === "create"
                ? { name: field(form, "name") }
                : settingsOf(form),
          }),
        NotFound: () =>
          Effect.succeed(
            redirect(list, [{ level: "error", text: t("Category not found.") }])
          ),
        PanelAccessDenied: (denied) =>
          Effect.succeed(refusedRedirect({ back, reason: denied.reason, t })),
      }),
      providePanelServices(context)
    );
  }
);
