import { implement } from "@zagrajmy/capability/implement";
import { Effect, Option } from "effect";
import type { DateTime } from "effect";

import { EVENT_TIME_ZONE } from "../availability.js";
import {
  createCategoryContract,
  deleteCategoryContract,
  updateCategoryContract,
} from "../contracts.js";
import type { EventId } from "../ids.js";
import { instantOfWallClock } from "../placement.js";
import { ProposalCategoryStore } from "../ports/proposal-category-store.js";
import { StoreTransaction } from "../ports/transaction.js";
import { uniqueSlug } from "../unique-slug.js";
import { requirePanelEvent } from "./access.js";
import { FormInvalid, formError } from "./schemas.js";
import type {
  CategoryForm,
  CategoryRef,
  CategorySettingsForm,
  FormError,
} from "./schemas.js";

const NAME_MAX_LENGTH = 255;

export const CATEGORY_HAS_PROPOSALS =
  "Cannot delete category with existing proposals.";

const nameErrors = (name: string): readonly FormError[] => {
  if (name === "") {
    return [formError("name", "Category name is required.")];
  }

  return name.length > NAME_MAX_LENGTH
    ? [formError("name", "Category name is too long (max 255 characters).")]
    : [];
};

const optionalTime = (
  raw: string,
  field: string
): readonly [Option.Option<DateTime.Utc | null>, readonly FormError[]] => {
  if (raw.trim() === "") {
    return [Option.some(null), []];
  }

  const instant = instantOfWallClock({
    timeZone: EVENT_TIME_ZONE,
    wall: raw.trim(),
  });

  return Option.isSome(instant)
    ? [instant, []]
    : [Option.none(), [formError(field, "Enter a valid date/time.")]];
};

const limitOf = (
  raw: string,
  field: string
): readonly [number, readonly FormError[]] => {
  const trimmed = raw.trim();

  if (trimmed === "") {
    return [0, []];
  }

  if (!/^[+-]?\d+$/u.test(trimmed)) {
    return [0, [formError(field, "Enter a whole number.")]];
  }

  const limit = Number(trimmed);

  return limit < 0
    ? [
        0,
        [
          formError(
            field,
            "Ensure this value is greater than or equal to %(limit_value)s.",
            { limit_value: 0 }
          ),
        ],
      ]
    : [limit, []];
};

const categorySlug = (options: Readonly<{ eventId: EventId; name: string }>) =>
  Effect.gen(function* freeCategorySlug() {
    const categories = yield* ProposalCategoryStore;

    return yield* uniqueSlug({
      exists: (slug) =>
        categories.slugExists({ eventId: options.eventId, slug }),
      fallback: "category",
      title: options.name,
    });
  });

export const createCategoryHandler = Effect.fn("Panel.createCategory")(
  function* createCategoryHandler(form: CategoryForm) {
    const { event } = yield* requirePanelEvent({
      mode: "write",
      slug: form.eventSlug,
    });

    const name = form.name.trim();
    const errors = nameErrors(name);

    if (errors.length > 0) {
      return yield* new FormInvalid({ errors });
    }

    const categories = yield* ProposalCategoryStore;
    const transaction = yield* StoreTransaction;

    const created = yield* transaction.atomic(
      Effect.gen(function* insertCategory() {
        const slug = yield* categorySlug({ eventId: event.id, name });

        return yield* categories.create({ eventId: event.id, name, slug });
      })
    );

    return { slug: created.slug };
  }
);

export const updateCategoryHandler = Effect.fn("Panel.updateCategory")(
  function* updateCategoryHandler(form: CategorySettingsForm) {
    const { event } = yield* requirePanelEvent({
      mode: "write",
      slug: form.eventSlug,
    });

    const categories = yield* ProposalCategoryStore;

    const category = yield* categories.readBySlug({
      eventId: event.id,
      slug: form.categorySlug,
    });

    const name = form.name.trim();
    const [start, startErrors] = optionalTime(form.startTime, "start_time");
    const [end, endErrors] = optionalTime(form.endTime, "end_time");

    const [minimum, minimumErrors] = limitOf(
      form.minParticipantsLimit,
      "min_participants_limit"
    );

    const [maximum, maximumErrors] = limitOf(
      form.maxParticipantsLimit,
      "max_participants_limit"
    );

    const fieldErrors = [
      ...nameErrors(name),
      ...startErrors,
      ...endErrors,
      ...minimumErrors,
      ...maximumErrors,
    ];

    const errors =
      fieldErrors.length === 0 &&
      minimum > 0 &&
      maximum > 0 &&
      minimum > maximum
        ? [formError("", "Minimum participants limit cannot exceed maximum.")]
        : fieldErrors;

    if (errors.length > 0 || Option.isNone(start) || Option.isNone(end)) {
      return yield* new FormInvalid({ errors });
    }

    const transaction = yield* StoreTransaction;

    yield* transaction.atomic(
      categories.update({
        changes: {
          asksAvailability: form.asksAvailability,
          description: form.description.trim(),
          endTime: end.value,
          maxParticipantsLimit: maximum,
          minParticipantsLimit: minimum,
          name,
          startTime: start.value,
        },
        id: category.id,
      })
    );

    return {};
  }
);

export const deleteCategoryHandler = Effect.fn("Panel.deleteCategory")(
  function* deleteCategoryHandler(ref: CategoryRef) {
    const { event } = yield* requirePanelEvent({
      mode: "write",
      slug: ref.eventSlug,
    });

    const categories = yield* ProposalCategoryStore;
    const transaction = yield* StoreTransaction;

    const category = yield* categories.readBySlug({
      eventId: event.id,
      slug: ref.categorySlug,
    });

    return yield* transaction.atomic(
      Effect.gen(function* removeCategory() {
        if (yield* categories.hasProposals(category.id)) {
          return yield* new FormInvalid({
            errors: [formError("", CATEGORY_HAS_PROPOSALS)],
          });
        }

        yield* categories.delete(category.id);

        return {};
      })
    );
  }
);

export const createCategory = implement(
  createCategoryContract,
  createCategoryHandler
);

export const updateCategory = implement(
  updateCategoryContract,
  updateCategoryHandler
);

export const deleteCategory = implement(
  deleteCategoryContract,
  deleteCategoryHandler
);
