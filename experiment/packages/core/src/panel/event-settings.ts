import { implement } from "@zagrajmy/capability/implement";
import { DateTime, Effect, Option, Schema } from "effect";

import { EVENT_TIME_ZONE } from "../availability.js";
import { updateEventSettingsContract } from "../contracts.js";
import { isPublished } from "../event.js";
import type { Event, EventSettingsChanges } from "../event.js";
import { instantOfWallClock } from "../placement.js";
import { EventStore } from "../ports/event-store.js";
import { MediaStore } from "../ports/media-store.js";
import { StoreTransaction } from "../ports/transaction.js";
import { requirePanelEvent } from "./access.js";
import { FormInvalid, PublicationChoice, formError } from "./schemas.js";
import type {
  EventSettingsForm,
  FormError,
  SphereOverride,
} from "./schemas.js";
import {
  IMAGE_SUFFIXES,
  ImageCheck,
  checkImageDataUrl,
  checkLogoDataUrl,
} from "./uploads.js";

const NAME_MAX_LENGTH = 255;

const SLUG_MAX_LENGTH = 50;

const ADDRESS_MAX_LENGTH = 255;

const MAX_ADDRESS_LINES = 2;

const ORIGINAL_NAME_MAX_LENGTH = 255;

const SLUG_PATTERN = /^[-a-zA-Z0-9_]+$/u;

export const SLUG_TAKEN = "An event with this slug already exists.";

export const END_BEFORE_START = "End time must be after start time.";

export const PUBLICATION_AFTER_START =
  "Publication time must not be after start time.";

const INVALID_DATE_TIME = "Enter a valid date/time.";

export const overrideOf = (choice: SphereOverride): boolean | null => {
  if (choice === "true") {
    return true;
  }

  return choice === "false" ? false : null;
};

export const choiceOf = (value: boolean | null): SphereOverride => {
  if (value === null) {
    return "";
  }

  return value ? "true" : "false";
};

export const publicationChoiceOf = (
  event: Event,
  now: DateTime.Utc
): PublicationChoice => {
  if (event.visibility === "unlisted") {
    return "link_only";
  }

  return isPublished(event, now) ? "public_now" : "scheduled";
};

const earlier = (left: DateTime.Utc, right: DateTime.Utc) =>
  DateTime.isLessThan(left, right) ? left : right;

export const resolvePublication = (options: {
  readonly choice: PublicationChoice;
  readonly chosenTime: DateTime.Utc | null;
  readonly event: Event;
  readonly now: DateTime.Utc;
  readonly startTime: DateTime.Utc;
}): Pick<EventSettingsChanges, "publicationTime" | "visibility"> => {
  const stored = options.event.publicationTime;
  const kept = stored === null ? null : earlier(stored, options.startTime);

  if (options.choice === "scheduled") {
    return { publicationTime: options.chosenTime, visibility: "public" };
  }

  if (options.choice === "link_only") {
    return { publicationTime: kept, visibility: "unlisted" };
  }

  return {
    publicationTime: isPublished(options.event, options.now)
      ? kept
      : earlier(options.now, options.startTime),
    visibility: "public",
  };
};

const wallClock = (raw: string) =>
  instantOfWallClock({ timeZone: EVENT_TIME_ZONE, wall: raw });

const requiredTime = (
  raw: string,
  field: string,
  required: string
): readonly [Option.Option<DateTime.Utc>, readonly FormError[]] => {
  if (raw.trim() === "") {
    return [Option.none(), [formError(field, required)]];
  }

  const instant = wallClock(raw);

  return [
    instant,
    Option.isNone(instant) ? [formError(field, INVALID_DATE_TIME)] : [],
  ];
};

const nameErrors = (name: string): readonly FormError[] => {
  if (name === "") {
    return [formError("name", "Event name is required.")];
  }

  return name.length > NAME_MAX_LENGTH
    ? [formError("name", "Event name is too long (max 255 characters).")]
    : [];
};

const slugErrors = (slug: string): readonly FormError[] => {
  if (slug === "") {
    return [formError("slug", "Event slug is required.")];
  }

  if (!SLUG_PATTERN.test(slug)) {
    return [
      formError(
        "slug",
        "Enter a valid “slug” consisting of letters, numbers, underscores or hyphens."
      ),
    ];
  }

  return slug.length > SLUG_MAX_LENGTH
    ? [
        formError(
          "slug",
          "Ensure this value has at most %(limit_value)d characters (it has %(show_value)d).",
          { limit_value: SLUG_MAX_LENGTH, show_value: slug.length }
        ),
      ]
    : [];
};

export const cleanAddress = (raw: string) =>
  raw
    .split(/\r\n|\r|\n/u)
    .map((line) => line.trim())
    .filter((line) => line !== "");

const addressErrors = (lines: readonly string[]): readonly FormError[] => {
  if (lines.length > MAX_ADDRESS_LINES) {
    return [formError("address", "An address can have at most two lines.")];
  }

  return lines.join("\n").length > ADDRESS_MAX_LENGTH
    ? [
        formError(
          "address",
          "Ensure this value has at most %(limit_value)d characters (it has %(show_value)d).",
          {
            limit_value: ADDRESS_MAX_LENGTH,
            show_value: lines.join("\n").length,
          }
        ),
      ]
    : [];
};

export const checkedImage = (
  field: string,
  image: EventSettingsForm["coverImage"],
  check: (dataUrl: string) => ImageCheck = checkImageDataUrl
): readonly [
  Option.Option<
    Readonly<{
      bytes: Uint8Array;
      kind: keyof typeof IMAGE_SUFFIXES;
      name: string;
    }>
  >,
  readonly FormError[],
] => {
  if (image === null) {
    return [Option.none(), []];
  }

  const checked = check(image.dataUrl);

  return ImageCheck.$is("Refused")(checked)
    ? [Option.none(), [formError(field, checked.msgid)]]
    : [
        Option.some({
          bytes: checked.bytes,
          kind: checked.kind,
          name: image.name.slice(0, ORIGINAL_NAME_MAX_LENGTH),
        }),
        [],
      ];
};

const cleanForm = (form: EventSettingsForm) => {
  const name = form.name.trim();
  const slug = form.slug.trim();
  const address = cleanAddress(form.address);
  const [cover, coverErrors] = checkedImage("cover_image", form.coverImage);
  const [logo, logoErrors] = checkedImage("logo", form.logo, checkLogoDataUrl);

  const [startTime, startErrors] = requiredTime(
    form.startTime,
    "start_time",
    "Start time is required."
  );

  const [endTime, endErrors] = requiredTime(
    form.endTime,
    "end_time",
    "End time is required."
  );

  const publicationTime =
    form.publicationTime.trim() === ""
      ? Option.some(Option.none<DateTime.Utc>())
      : Option.map(wallClock(form.publicationTime), Option.some);

  const choice = Schema.decodeUnknownOption(PublicationChoice)(
    form.publication
  );

  const publicationErrors = [
    ...(Option.isSome(choice)
      ? []
      : [
          formError(
            "publication",
            "Select a valid choice. %(value)s is not one of the available choices.",
            { value: form.publication }
          ),
        ]),
    ...(Option.isNone(publicationTime)
      ? [formError("publication_time", INVALID_DATE_TIME)]
      : []),
  ];

  const errors = [
    ...nameErrors(name),
    ...coverErrors,
    ...slugErrors(slug),
    ...addressErrors(address),
    ...logoErrors,
    ...publicationErrors,
    ...startErrors,
    ...endErrors,
  ];

  if (
    errors.length > 0 ||
    Option.isNone(startTime) ||
    Option.isNone(endTime) ||
    Option.isNone(publicationTime) ||
    Option.isNone(choice)
  ) {
    return Effect.fail(new FormInvalid({ errors }));
  }

  return Effect.succeed({
    address: address.join("\n"),
    choice: choice.value,
    chosenTime: Option.getOrNull(publicationTime.value),
    cover,
    endTime: endTime.value,
    logo,
    name,
    slug,
    startTime: startTime.value,
  });
};

const fieldFailure = (field: string, msgid: string) =>
  new FormInvalid({ errors: [formError(field, msgid)] });

export const storedImage = Effect.fn("Panel.storeImage")(function* storedImage(
  image: Option.Option<
    Readonly<{
      bytes: Uint8Array;
      kind: keyof typeof IMAGE_SUFFIXES;
      name: string;
    }>
  >,
  clear: boolean,
  folder: string
) {
  if (Option.isSome(image)) {
    const path = yield* (yield* MediaStore).save({
      bytes: image.value.bytes,
      folder,
      suffix: IMAGE_SUFFIXES[image.value.kind],
    });

    return Option.some({ name: image.value.name, path });
  }

  return clear ? Option.some({ name: "", path: "" }) : Option.none();
});

export const updateEventSettingsHandler = Effect.fn(
  "Panel.updateEventSettings"
)(function* updateEventSettingsHandler(form: EventSettingsForm) {
  const { event } = yield* requirePanelEvent({
    mode: "write",
    slug: form.eventSlug,
  });

  const cleaned = yield* cleanForm(form);
  const now = yield* DateTime.now;

  const publication = resolvePublication({
    choice: cleaned.choice,
    chosenTime: cleaned.chosenTime,
    event,
    now,
    startTime: cleaned.startTime,
  });

  if (!DateTime.isLessThan(cleaned.startTime, cleaned.endTime)) {
    return yield* fieldFailure("end_time", END_BEFORE_START);
  }

  if (
    publication.publicationTime !== null &&
    DateTime.isGreaterThan(publication.publicationTime, cleaned.startTime)
  ) {
    return yield* fieldFailure("publication_time", PUBLICATION_AFTER_START);
  }

  const events = yield* EventStore;
  const transaction = yield* StoreTransaction;

  return yield* transaction.atomic(
    Effect.gen(function* writeSettings() {
      const cover = yield* storedImage(
        cleaned.cover,
        form.coverImageClear,
        "events"
      );

      const logo = yield* storedImage(cleaned.logo, form.logoClear, "events");

      const changes: EventSettingsChanges = {
        address: cleaned.address,
        allowFacilitatorSessionEdit: overrideOf(
          form.allowFacilitatorSessionEdit
        ),
        autoConfirmSessions: form.autoConfirmSessions,
        coverImage: Option.getOrNull(cover),
        description: form.description,
        endTime: cleaned.endTime,
        logo: Option.getOrNull(logo),
        name: cleaned.name,
        parleyEnabled: overrideOf(form.parleyEnabled),
        publicationTime: publication.publicationTime,
        requireSessionSpace: overrideOf(form.requireSessionSpace),
        slug: cleaned.slug,
        startTime: cleaned.startTime,
        useParticipantsLabel: form.useParticipantsLabel,
        useSessionCoverPlaceholders: form.useSessionCoverPlaceholders,
        visibility: publication.visibility,
      };

      yield* events
        .updateSettings({ changes, id: event.id })
        .pipe(
          Effect.catchTag("DuplicateName", () =>
            Effect.fail(fieldFailure("slug", SLUG_TAKEN))
          )
        );

      return { slug: cleaned.slug };
    })
  );
});

export const updateEventSettings = implement(
  updateEventSettingsContract,
  updateEventSettingsHandler
);

export const loadEventSettingsDefaults = Effect.fn(
  "Panel.loadEventSettingsDefaults"
)(function* loadEventSettingsDefaults(event: Event) {
  return yield* (yield* EventStore).readSettingsDefaults(event.id);
});
