import { ProposalCategoryStore } from "@zagrajmy/core";
import type { Event, ProposalCategory } from "@zagrajmy/core";
import { EVENT_TIME_ZONE } from "@zagrajmy/core/availability";
import type { FormError } from "@zagrajmy/core/contracts";
import { wallClockOf } from "@zagrajmy/core/placement";
import { formatDate } from "@zagrajmy/i18n";
import { Context, DateTime, Effect, Option } from "effect";

import type {
  CategoryFormFlags,
  CategoryFormValues,
  CategoryWindow,
  CfpFlags,
} from "../../../client/panel/cfp/flags.js";
import type { RequestContext } from "../../request-context.js";
import { CsrfToken } from "./context.js";

const windowOf = (
  options: Readonly<{
    end: DateTime.Utc | null;
    now: DateTime.Utc;
    start: DateTime.Utc | null;
  }>
): CategoryWindow => {
  const { end, now, start } = options;

  if (start === null && end === null) {
    return "not_set";
  }

  if (end !== null && DateTime.isGreaterThan(now, end)) {
    return "closed";
  }

  if (start !== null && DateTime.isLessThan(now, start)) {
    return "upcoming";
  }

  return start === null ? "not_set" : "active";
};

export const loadCfp = Effect.fn("PanelPages.loadCfp")(function* loadCfp(
  context: RequestContext,
  event: Event
) {
  const store = yield* ProposalCategoryStore;
  const categories = yield* store.listByEvent(event.id);
  const stats = yield* store.stats(event.id);
  const now = yield* DateTime.now;

  const short = (value: DateTime.Utc | null) =>
    value === null
      ? "—"
      : formatDate({
          format: "d M H:i",
          locale: context.translator.locale,
          value: DateTime.formatIso(value),
        });

  const flags: CfpFlags = {
    categories: categories.map((category) => {
      const counts = stats.find((stat) => stat.categoryId === category.id);

      return {
        acceptedCount: counts?.acceptedCount ?? 0,
        hasProposals: (counts?.proposalsCount ?? 0) > 0,
        name: category.name,
        proposalsCount: counts?.proposalsCount ?? 0,
        slug: category.slug,
        window: windowOf({
          end: category.endTime,
          now,
          start: category.startTime,
        }),
        windowLabel:
          category.startTime === null && category.endTime === null
            ? ""
            : `${short(category.startTime)} – ${short(category.endTime)}`,
      };
    }),
    eventSlug: event.slug,
  };

  return flags;
});

export type PostedCategoryForm = Readonly<{
  errors: readonly FormError[];
  values: Partial<CategoryFormValues>;
}>;

export const PostedCategoryForm = Context.Reference<
  Option.Option<PostedCategoryForm>
>("@zagrajmy/web/PostedCategoryForm", { defaultValue: () => Option.none() });

const cfpPath = (event: Event, rest: string) =>
  `/panel/event/${event.slug}/cfp/${rest}`;

const wallOrEmpty = (instant: DateTime.Utc | null) =>
  instant === null ? "" : wallClockOf({ instant, timeZone: EVENT_TIME_ZONE });

const valuesOf = (category: ProposalCategory): CategoryFormValues => ({
  asksAvailability: category.asksAvailability,
  description: category.description,
  endTime: wallOrEmpty(category.endTime),
  maxParticipantsLimit: String(category.maxParticipantsLimit),
  minParticipantsLimit: String(category.minParticipantsLimit),
  name: category.name,
  startTime: wallOrEmpty(category.startTime),
});

const emptyValues: CategoryFormValues = {
  asksAvailability: false,
  description: "",
  endTime: "",
  maxParticipantsLimit: "0",
  minParticipantsLimit: "0",
  name: "",
  startTime: "",
};

const withPosted = Effect.fn("PanelPages.withPostedCategory")(
  function* withPosted(raw: Omit<CategoryFormFlags, "csrfToken">) {
    const posted = yield* PostedCategoryForm;
    const flags: CategoryFormFlags = { ...raw, csrfToken: yield* CsrfToken };

    return Option.match(posted, {
      onNone: () => flags,
      onSome: ({ errors, values }): CategoryFormFlags => ({
        ...flags,
        errors,
        values: { ...flags.values, ...values },
      }),
    });
  }
);

export const loadCategoryCreate = Effect.fn("PanelPages.loadCategoryCreate")(
  function* loadCategoryCreate(event: Event) {
    return yield* withPosted({
      action: cfpPath(event, "create"),
      editing: false,
      errors: [],
      values: emptyValues,
    });
  }
);

export const loadCategoryEdit = Effect.fn("PanelPages.loadCategoryEdit")(
  function* loadCategoryEdit(event: Event, slug: string) {
    const found = yield* (yield* ProposalCategoryStore)
      .readBySlug({ eventId: event.id, slug })
      .pipe(
        Effect.asSome,
        Effect.catchTag("NotFound", () => Effect.succeedNone)
      );

    if (Option.isNone(found)) {
      return Option.none<CategoryFormFlags>();
    }

    return Option.some(
      yield* withPosted({
        action: cfpPath(event, found.value.slug),
        editing: true,
        errors: [],
        values: valuesOf(found.value),
      })
    );
  }
);
