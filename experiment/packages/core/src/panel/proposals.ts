import { implement } from "@zagrajmy/capability/implement";
import { DateTime, Effect, Option } from "effect";

import type { AgendaItem } from "../agenda-item.js";
import { AppConfig } from "../app-config.js";
import { EVENT_TIME_ZONE } from "../availability.js";
import {
  acceptProposalContract,
  bulkChangeProposalStatusContract,
  changeProposalStatusContract,
  deleteProposalContract,
  restoreProposalContract,
  saveProposalContract,
} from "../contracts.js";
import { fillFreedSeats } from "../enrollment/promotion-service.js";
import type { Event } from "../event.js";
import {
  FacilitatorId,
  ProposalCategoryId,
  SessionId,
  SpaceId,
  TimeSlotId,
  TrackId,
} from "../ids.js";
import type { EventId, UserId } from "../ids.js";
import {
  instantOfWallClock,
  placementEnd,
  placementMinutes,
  resolveEventToggle,
  widenedDates,
} from "../placement.js";
import { AgendaItemStore } from "../ports/agenda-item-store.js";
import { ChangeLogStore } from "../ports/change-log-store.js";
import { CurrentSphere } from "../ports/current-sphere.js";
import { EventStore } from "../ports/event-store.js";
import { FacilitatorStore } from "../ports/facilitator-store.js";
import { MediaStore } from "../ports/media-store.js";
import { PanelStore } from "../ports/panel-store.js";
import { ProposalCategoryStore } from "../ports/proposal-category-store.js";
import { SessionStore } from "../ports/session-store.js";
import { NotFound } from "../ports/store-error.js";
import { TrackStore } from "../ports/track-store.js";
import { StoreTransaction } from "../ports/transaction.js";
import type { SessionStatus } from "../session.js";
import { uniqueSlug } from "../unique-slug.js";
import { requirePanelEvent } from "./access.js";
import { FormInvalid, ProposalScheduled, formError } from "./schemas.js";
import type { FormError, ProposalAcceptance, ProposalForm } from "./schemas.js";
import { IMAGE_SUFFIXES, ImageCheck, checkImageDataUrl } from "./uploads.js";
import type { ImageKind } from "./uploads.js";

const TEXT_MAX_LENGTH = 255;

const MAX_DURATION_HOURS = 24;

const MAX_DURATION_MINUTES = 59;

const STORAGE_LIMIT = 2_147_483_647;

const limitChangeMayFreeSeats = (before: number, after: number): boolean =>
  after === 0 || after > before;

export const readProposalInEvent = Effect.fn("Panel.readProposalInEvent")(
  function* readProposalInEvent(options: {
    readonly eventId: EventId;
    readonly proposalId: number;
  }) {
    const session = yield* (yield* SessionStore).read(
      SessionId.make(options.proposalId)
    );

    if (session.eventId !== options.eventId || session.deletedAt !== null) {
      return yield* new NotFound({
        entity: "Session",
        key: String(options.proposalId),
      });
    }

    return session;
  }
);

const TITLE_MAX_LENGTH = 255;

const truncated = (text: string) =>
  text.length > TITLE_MAX_LENGTH
    ? `${text.slice(0, TITLE_MAX_LENGTH - 1)}…`
    : text;

const announceAcceptance = Effect.fn("Panel.announceAcceptance")(
  function* announceAcceptance(options: {
    readonly event: Readonly<{ name: string; slug: string }>;
    readonly placed: boolean;
    readonly session: Readonly<{
      id: SessionId;
      presenterId: UserId | null;
      title: string;
    }>;
  }) {
    const { event, placed, session } = options;
    const sphere = yield* CurrentSphere;
    const config = yield* AppConfig;

    const facilitators =
      (yield* (yield* SessionStore).facilitatorsBySession([session.id])).get(
        session.id
      ) ?? [];

    const recipientIds = [
      session.presenterId,
      ...facilitators.map((facilitator) => facilitator.userId),
    ].filter((id): id is UserId => id !== null);

    const page = `${config.publicOrigin.protocol}//${sphere.domain}/event/${event.slug}/`;

    yield* (yield* PanelStore).announceAcceptance({
      body: placed
        ? `Your proposal for ${event.name} was accepted and added to the agenda.`
        : `Your proposal for ${event.name} was accepted. It will appear on the agenda once the organizers give it a time and place.`,
      recipientIds,
      sessionId: session.id,
      title: truncated(`Accepted: ${session.title}`),
      url: placed ? `${page}?session=${session.id}` : page,
    });
  }
);

const applyStatus = Effect.fn("Panel.applyProposalStatus")(
  function* applyStatus(change: {
    readonly event: Event;
    readonly proposalId: number;
    readonly status: SessionStatus;
  }) {
    const { event } = change;

    const session = yield* readProposalInEvent({
      eventId: event.id,
      proposalId: change.proposalId,
    });

    const placed = yield* (yield* AgendaItemStore).readBySession(session.id);

    yield* change.status !== "accepted" && Option.isSome(placed)
      ? Effect.fail(new ProposalScheduled())
      : Effect.void;

    yield* (yield* SessionStore).update({
      changes: { status: change.status },
      eventId: event.id,
      id: session.id,
    });

    yield* change.status === "accepted" && session.status !== "accepted"
      ? announceAcceptance({ event, placed: Option.isSome(placed), session })
      : Effect.void;
  }
);

export const changeProposalStatusHandler = Effect.fn(
  "Panel.changeProposalStatus"
)(function* changeProposalStatusHandler(change: {
  readonly eventSlug: string;
  readonly proposalId: number;
  readonly status: SessionStatus;
}) {
  const { event } = yield* requirePanelEvent({
    mode: "write",
    slug: change.eventSlug,
  });

  const transaction = yield* StoreTransaction;

  yield* transaction.atomic(
    applyStatus({
      event,
      proposalId: change.proposalId,
      status: change.status,
    })
  );

  return {};
});

export const bulkChangeProposalStatusHandler = Effect.fn(
  "Panel.bulkChangeProposalStatus"
)(function* bulkChangeProposalStatusHandler(change: {
  readonly eventSlug: string;
  readonly proposalIds: readonly number[];
  readonly status: SessionStatus;
}) {
  const { event } = yield* requirePanelEvent({
    mode: "write",
    slug: change.eventSlug,
  });

  const transaction = yield* StoreTransaction;

  const outcomes = yield* Effect.forEach(
    [...new Set(change.proposalIds)],
    (proposalId) =>
      transaction
        .atomic(applyStatus({ event, proposalId, status: change.status }))
        .pipe(
          Effect.as("applied" as const),
          Effect.catchTag("ProposalScheduled", () =>
            Effect.succeed("scheduled" as const)
          ),
          Effect.catchTag("NotFound", () => Effect.succeed("missing" as const))
        )
  );

  const count = (outcome: (typeof outcomes)[number]) =>
    outcomes.filter((found) => found === outcome).length;

  return {
    applied: count("applied"),
    missing: count("missing"),
    scheduled: count("scheduled"),
  };
});

export const deleteProposalHandler = Effect.fn("Panel.deleteProposal")(
  function* deleteProposalHandler(ref: {
    readonly eventSlug: string;
    readonly proposalId: number;
  }) {
    const { access, event } = yield* requirePanelEvent({
      mode: "write",
      slug: ref.eventSlug,
    });

    const sessions = yield* SessionStore;
    const agenda = yield* AgendaItemStore;
    const transaction = yield* StoreTransaction;

    yield* transaction.atomic(
      Effect.gen(function* deleteScopedProposal() {
        const session = yield* readProposalInEvent({
          eventId: event.id,
          proposalId: ref.proposalId,
        });

        const placed = yield* agenda.readBySession(session.id);

        if (Option.isSome(placed)) {
          const item = placed.value;

          yield* agenda.delete({ eventId: event.id, id: item.id });
          yield* sessions.update({
            changes: { scheduleConfirmed: false, status: "pending" },
            eventId: event.id,
            id: session.id,
          });
          yield* (yield* ChangeLogStore).logScheduleChange({
            action: "unassign",
            eventId: event.id,
            movedFromId: null,
            newEndTime: null,
            newSpaceId: null,
            newStartTime: null,
            oldEndTime: item.endTime,
            oldSpaceId: item.spaceId,
            oldStartTime: item.startTime,
            sessionId: session.id,
            userId: access.viewer.id,
          });
        }

        yield* sessions.softDelete({ eventId: event.id, id: session.id });
      })
    );

    return {};
  }
);

export const restoreProposalHandler = Effect.fn("Panel.restoreProposal")(
  function* restoreProposalHandler(ref: {
    readonly eventSlug: string;
    readonly proposalId: number;
  }) {
    const { event } = yield* requirePanelEvent({
      mode: "write",
      slug: ref.eventSlug,
    });

    yield* (yield* SessionStore).restore({
      eventId: event.id,
      id: SessionId.make(ref.proposalId),
    });

    return {};
  }
);

const optionalCount = (options: {
  readonly errors: FormError[];
  readonly field: string;
  readonly max?: number;
  readonly raw: string;
}) => {
  const raw = options.raw.trim();

  if (raw === "") {
    return 0;
  }

  if (!/^\d+$/u.test(raw)) {
    options.errors.push(formError(options.field, "Enter a whole number."));

    return 0;
  }

  const value = Number(raw);
  const max = options.max ?? STORAGE_LIMIT;

  if (value > max) {
    options.errors.push(
      formError(
        options.field,
        "Ensure this value is less than or equal to %(limit_value)s.",
        {
          limit_value: max,
        }
      )
    );
  }

  return value;
};

const requiredText = (options: {
  readonly errors: FormError[];
  readonly field: string;
  readonly message: string;
  readonly raw: string;
}) => {
  const value = options.raw.trim();

  if (value === "") {
    options.errors.push(formError(options.field, options.message));
  } else if (value.length > TEXT_MAX_LENGTH) {
    options.errors.push(
      formError(
        options.field,
        "Ensure this value has at most %(limit_value)d characters (it has %(show_value)d).",
        { limit_value: TEXT_MAX_LENGTH, show_value: value.length }
      )
    );
  }

  return value;
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

export const isoDuration = (hours: number, minutes: number) => {
  if (hours === 0 && minutes === 0) {
    return "";
  }

  return `PT${hours > 0 ? `${hours}H` : ""}${minutes > 0 ? `${minutes}M` : ""}`;
};

export const CUSTOM_DURATION = "custom";

const pickedDuration = (options: {
  readonly category: Readonly<{ durations: readonly string[] }> | undefined;
  readonly errors: FormError[];
  readonly picked: string;
  readonly steppers: string;
}) => {
  const offered = options.category?.durations ?? [];

  if (offered.length === 0 || options.picked === CUSTOM_DURATION) {
    if (offered.length > 0 && options.steppers === "") {
      options.errors.push(
        formError("duration", "Enter how long the session lasts.")
      );
    }

    return options.steppers;
  }

  if (options.picked !== "" && !offered.includes(options.picked)) {
    options.errors.push(
      formError(
        "duration",
        "Select a valid choice. %(value)s is not one of the available choices.",
        {
          value: options.picked,
        }
      )
    );
  }

  return options.picked;
};

const cleanProposal = Effect.fn("Panel.cleanProposal")(
  function* cleanProposal(options: {
    readonly eventId: EventId;
    readonly form: ProposalForm;
  }) {
    const { form } = options;
    const errors: FormError[] = [];

    const categories = yield* (yield* ProposalCategoryStore).listByEvent(
      options.eventId
    );

    const title = requiredText({
      errors,
      field: "title",
      message: "Title is required.",
      raw: form.title,
    });

    const facilitatorName = requiredText({
      errors,
      field: "facilitator_name",
      message: "Presenter name is required.",
      raw: form.facilitatorName,
    });

    const category = categories.find(
      (known) => String(known.id) === form.categoryId.trim()
    );

    if (form.categoryId.trim() === "") {
      errors.push(formError("category_id", "Please select a category."));
    } else if (category === undefined) {
      errors.push(formError("category_id", "Invalid category selection."));
    }

    const contactEmail = form.contactEmail.trim();

    if (contactEmail !== "" && !EMAIL.test(contactEmail)) {
      errors.push(formError("contact_email", "Enter a valid email address."));
    }

    const participantsLimit = optionalCount({
      errors,
      field: "participants_limit",
      raw: form.participantsLimit,
    });

    const minAge = optionalCount({
      errors,
      field: "min_age",
      raw: form.minAge,
    });

    const hours = optionalCount({
      errors,
      field: "duration_hours",
      max: MAX_DURATION_HOURS,
      raw: form.durationHours,
    });

    const minutes = optionalCount({
      errors,
      field: "duration_minutes",
      max: MAX_DURATION_MINUTES,
      raw: form.durationMinutes,
    });

    const duration = pickedDuration({
      category,
      errors,
      picked: form.duration.trim(),
      steppers: isoDuration(hours, minutes),
    });

    if (form.proposalId === null && form.facilitatorIds.length === 0) {
      errors.push(formError("", "Please select at least one facilitator."));
    }

    if (errors.length > 0 || category === undefined) {
      return yield* new FormInvalid({ errors });
    }

    return {
      categoryId: ProposalCategoryId.make(category.id),
      contactEmail,
      description: form.description.trim(),
      duration,
      facilitatorName,
      minAge,
      participantsLimit,
      title,
    };
  }
);

const scopedIds = Effect.fn("Panel.scopedProposalIds")(
  function* scopedIds(options: {
    readonly eventId: EventId;
    readonly form: ProposalForm;
  }) {
    const facilitators = yield* (yield* FacilitatorStore).listByEvent({
      eventId: options.eventId,
      filters: {
        ids: options.form.facilitatorIds.map((id) => FacilitatorId.make(id)),
      },
    });

    const tracks = yield* (yield* TrackStore).listByEvent(options.eventId);

    const knownFacilitators = new Set<number>(
      facilitators.map((facilitator) => facilitator.id)
    );

    const knownTracks = new Set<number>(tracks.map((track) => track.id));

    return {
      facilitatorIds: options.form.facilitatorIds
        .filter((id) => knownFacilitators.has(id))
        .map((id) => FacilitatorId.make(id)),
      trackIds: options.form.trackIds
        .filter((id) => knownTracks.has(id))
        .map((id) => TrackId.make(id)),
    };
  }
);

const ORIGINAL_NAME_MAX_LENGTH = 255;

const checkedCover = (form: ProposalForm) => {
  if (form.coverImage === null) {
    return Effect.succeed(
      Option.none<
        Readonly<{ bytes: Uint8Array; kind: ImageKind; name: string }>
      >()
    );
  }

  const { name } = form.coverImage;
  const check = checkImageDataUrl(form.coverImage.dataUrl);

  return ImageCheck.$is("Refused")(check)
    ? Effect.fail(
        new FormInvalid({ errors: [formError("cover_image", check.msgid)] })
      )
    : Effect.succeed(
        Option.some({
          bytes: check.bytes,
          kind: check.kind,
          name: name.slice(0, ORIGINAL_NAME_MAX_LENGTH),
        })
      );
};

export const saveProposalHandler = Effect.fn("Panel.saveProposal")(
  function* saveProposalHandler(form: ProposalForm) {
    const { event } = yield* requirePanelEvent({
      mode: "write",
      slug: form.eventSlug,
    });

    const sessions = yield* SessionStore;
    const transaction = yield* StoreTransaction;
    const cover = yield* checkedCover(form);

    const storeCover = (id: SessionId) =>
      Effect.gen(function* writeCover() {
        if (Option.isSome(cover)) {
          const path = yield* (yield* MediaStore).save({
            bytes: cover.value.bytes,
            folder: "sessions",
            suffix: IMAGE_SUFFIXES[cover.value.kind],
          });

          yield* sessions.update({
            changes: {
              coverImage: path,
              coverImageOriginalName: cover.value.name,
            },
            eventId: event.id,
            id,
          });
        } else if (form.coverImageClear) {
          yield* sessions.update({
            changes: { coverImage: "", coverImageOriginalName: "" },
            eventId: event.id,
            id,
          });
        }
      });

    const saved = yield* transaction.atomic(
      Effect.gen(function* saveScopedProposal() {
        const existing =
          form.proposalId === null
            ? Option.none()
            : Option.some(
                yield* readProposalInEvent({
                  eventId: event.id,
                  proposalId: form.proposalId,
                })
              );

        const cleaned = yield* cleanProposal({ eventId: event.id, form });
        const ids = yield* scopedIds({ eventId: event.id, form });

        if (Option.isSome(existing)) {
          const session = existing.value;

          yield* sessions.update({
            changes: cleaned,
            eventId: event.id,
            id: session.id,
          });
          yield* sessions.setFacilitators({
            eventId: event.id,
            facilitatorIds: ids.facilitatorIds,
            sessionId: session.id,
          });
          yield* sessions.setTracks({
            eventId: event.id,
            sessionId: session.id,
            trackIds: ids.trackIds,
          });
          yield* storeCover(session.id);

          return {
            freesSeats: limitChangeMayFreeSeats(
              session.participantsLimit,
              cleaned.participantsLimit
            ),
            id: session.id,
          };
        }

        const slug = yield* uniqueSlug({
          exists: (candidate) =>
            sessions.slugExists({ eventId: event.id, slug: candidate }),
          fallback: "session",
          title: cleaned.title,
        });

        const id = yield* sessions.create({
          ...cleaned,
          availability: [],
          eventId: event.id,
          facilitatorIds: ids.facilitatorIds,
          ident: "",
          presenterId: null,
          scheduleConfirmed: false,
          slug,
          status: "pending",
          timeSlotIds: form.timeSlotIds.map((slot) => TimeSlotId.make(slot)),
          trackIds: ids.trackIds,
        });

        yield* storeCover(id);

        return { freesSeats: false, id };
      })
    );

    if (saved.freesSeats) {
      yield* fillFreedSeats(saved.id).pipe(
        Effect.catchTag("EnrollmentStoreError", (error) =>
          Effect.logError("raised limit left the waiting list unmoved").pipe(
            Effect.annotateLogs({ error: error.message, sessionId: saved.id })
          )
        )
      );
    }

    return { id: saved.id };
  }
);

const PLACEABLE_STATUSES: ReadonlySet<SessionStatus> = new Set([
  "accepted",
  "pending",
]);

const widenOrRefuse = (options: Parameters<typeof widenedDates>[0]) => {
  const widened = widenedDates(options);

  return widened.kind === "widened"
    ? Effect.succeed(widened)
    : Effect.fail(
        new FormInvalid({
          errors: [
            formError(
              "start_time",
              "This is before the event is published. Move the publication time in the event settings first."
            ),
          ],
        })
      );
};

const sameWallClock = (options: {
  readonly placed: AgendaItem;
  readonly spaceId: SpaceId | null;
  readonly start: DateTime.Utc;
  readonly end: DateTime.Utc;
}) =>
  options.placed.spaceId === options.spaceId &&
  DateTime.Equivalence(options.placed.startTime, options.start) &&
  DateTime.Equivalence(options.placed.endTime, options.end);

export const acceptProposalHandler = Effect.fn("Panel.acceptProposal")(
  function* acceptProposalHandler(acceptance: ProposalAcceptance) {
    const { access, event } = yield* requirePanelEvent({
      mode: "write",
      slug: acceptance.eventSlug,
    });

    const sessions = yield* SessionStore;
    const agenda = yield* AgendaItemStore;
    const events = yield* EventStore;
    const changeLog = yield* ChangeLogStore;
    const transaction = yield* StoreTransaction;

    yield* transaction.atomic(
      Effect.gen(function* acceptScopedProposal() {
        const session = yield* readProposalInEvent({
          eventId: event.id,
          proposalId: acceptance.proposalId,
        });

        const spaces = yield* sessions.readSpaceOptions(session.id);

        const spaceRequired = resolveEventToggle(
          yield* events.readSessionSpaceToggle(event.id)
        );

        const spaceId =
          acceptance.spaceId === null ? null : SpaceId.make(acceptance.spaceId);

        const known =
          spaceId === null
            ? !spaceRequired
            : spaces.some((space) => space.id === spaceId);

        yield* known
          ? Effect.void
          : Effect.fail(
              new NotFound({ entity: "Space", key: String(acceptance.spaceId) })
            );

        const start = yield* Option.match(
          instantOfWallClock({
            timeZone: EVENT_TIME_ZONE,
            wall: acceptance.startTime,
          }),
          {
            onNone: () =>
              Effect.fail(
                new FormInvalid({
                  errors: [formError("start_time", "Enter a valid date/time.")],
                })
              ),
            onSome: Effect.succeed,
          }
        );

        const end = placementEnd({
          minutes: placementMinutes(session.duration),
          start,
        });

        const placed = yield* agenda.readBySession(session.id);

        yield* PLACEABLE_STATUSES.has(session.status)
          ? Effect.void
          : Effect.fail(
              new FormInvalid({
                errors: [
                  formError("", "This proposal has already been accepted."),
                ],
              })
            );

        const unchanged =
          session.status === "accepted" &&
          Option.exists(placed, (item) =>
            sameWallClock({ end, placed: item, spaceId, start })
          );

        if (unchanged) {
          return;
        }

        const widened = yield* widenOrRefuse({ end, event, start });

        yield* events.updateDates({
          endTime: widened.endTime,
          id: event.id,
          startTime: widened.startTime,
        });

        const movedFromId = yield* Option.match(placed, {
          onNone: () => Effect.succeed(null),
          onSome: (item) =>
            Effect.gen(function* takeDown() {
              yield* agenda.delete({ eventId: event.id, id: item.id });

              return yield* changeLog.logScheduleChange({
                action: "unassign",
                eventId: event.id,
                movedFromId: null,
                newEndTime: null,
                newSpaceId: null,
                newStartTime: null,
                oldEndTime: item.endTime,
                oldSpaceId: item.spaceId,
                oldStartTime: item.startTime,
                sessionId: session.id,
                userId: access.viewer.id,
              });
            }),
        });

        const confirmed = event.autoConfirmSessions && Option.isNone(placed);

        yield* sessions.update({
          changes:
            session.status === "accepted"
              ? { scheduleConfirmed: confirmed }
              : {
                  facilitatorName: session.facilitatorName,
                  scheduleConfirmed: confirmed,
                  status: "accepted",
                },
          eventId: event.id,
          id: session.id,
        });

        yield* agenda.create({
          endTime: end,
          sessionId: session.id,
          spaceId,
          startTime: start,
        });
        yield* changeLog.logScheduleChange({
          action: "assign",
          eventId: event.id,
          movedFromId,
          newEndTime: end,
          newSpaceId: spaceId,
          newStartTime: start,
          oldEndTime: null,
          oldSpaceId: null,
          oldStartTime: null,
          sessionId: session.id,
          userId: access.viewer.id,
        });

        yield* session.status === "accepted"
          ? Effect.void
          : announceAcceptance({ event, placed: true, session });
      })
    );

    return {};
  }
);

export const acceptProposal = implement(
  acceptProposalContract,
  acceptProposalHandler
);

export const changeProposalStatus = implement(
  changeProposalStatusContract,
  changeProposalStatusHandler
);

export const bulkChangeProposalStatus = implement(
  bulkChangeProposalStatusContract,
  bulkChangeProposalStatusHandler
);

export const deleteProposal = implement(
  deleteProposalContract,
  deleteProposalHandler
);

export const restoreProposal = implement(
  restoreProposalContract,
  restoreProposalHandler
);

export const saveProposal = implement(
  saveProposalContract,
  saveProposalHandler
);
