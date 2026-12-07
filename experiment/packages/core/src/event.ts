import { DateTime, Schema } from "effect";

import { EventId } from "./ids.js";
import { SphereId } from "./sphere.js";

export const EventVisibility = Schema.Literals(["public", "unlisted"]);

export type EventVisibility = typeof EventVisibility.Type;

export const EventSummary = Schema.Struct({
  endTime: Schema.String,
  id: EventId,
  name: Schema.String,
  slug: Schema.String,
  sphereId: SphereId,
  startTime: Schema.String,
});

export type EventSummary = typeof EventSummary.Type;

const EventTimes = {
  endTime: Schema.DateTimeUtc,
  proposalEndTime: Schema.NullOr(Schema.DateTimeUtc),
  proposalStartTime: Schema.NullOr(Schema.DateTimeUtc),
  publicationTime: Schema.NullOr(Schema.DateTimeUtc),
  startTime: Schema.DateTimeUtc,
};

export const Event = Schema.Struct({
  ...EventTimes,
  address: Schema.String,
  allowFacilitatorSessionEdit: Schema.NullOr(Schema.Boolean),
  autoConfirmSessions: Schema.Boolean,
  coverImage: Schema.String,
  coverImageOriginalName: Schema.String,
  description: Schema.String,
  id: EventId,
  logo: Schema.String,
  logoOriginalName: Schema.String,
  name: Schema.String,
  proposalDescription: Schema.String,
  slug: Schema.String,
  sphereId: SphereId,
  useParticipantsLabel: Schema.Boolean,
  useSessionCoverPlaceholders: Schema.Boolean,
  visibility: EventVisibility,
});

export type Event = typeof Event.Type;

export const EventListItem = Schema.Struct({
  ...EventTimes,
  coverImage: Schema.String,
  description: Schema.String,
  id: EventId,
  name: Schema.String,
  sessionCount: Schema.Int,
  slug: Schema.String,
  visibility: EventVisibility,
});

export type EventListItem = typeof EventListItem.Type;

export const EventProposalSettings = Schema.Struct({
  allowAnonymousProposals: Schema.Boolean,
  description: Schema.String,
  id: Schema.Int,
});

export type EventProposalSettings = typeof EventProposalSettings.Type;

export const SessionSpaceToggle = Schema.Struct({
  eventOverride: Schema.NullOr(Schema.Boolean),
  sphereDefault: Schema.Boolean,
});

export const EventSettingsDefaults = Schema.Struct({
  eventParleyEnabled: Schema.NullOr(Schema.Boolean),
  eventRequireSessionSpace: Schema.NullOr(Schema.Boolean),
  sphereAllowFacilitatorSessionEdit: Schema.Boolean,
  sphereParleyEventsEnabled: Schema.Boolean,
  sphereRequireSessionSpace: Schema.Boolean,
});

export type EventSettingsDefaults = typeof EventSettingsDefaults.Type;

export const EventSettingsChanges = Schema.Struct({
  address: Schema.String,
  allowFacilitatorSessionEdit: Schema.NullOr(Schema.Boolean),
  autoConfirmSessions: Schema.Boolean,
  coverImage: Schema.NullOr(
    Schema.Struct({ name: Schema.String, path: Schema.String })
  ),
  description: Schema.String,
  endTime: Schema.DateTimeUtc,
  logo: Schema.NullOr(
    Schema.Struct({ name: Schema.String, path: Schema.String })
  ),
  name: Schema.String,
  parleyEnabled: Schema.NullOr(Schema.Boolean),
  publicationTime: Schema.NullOr(Schema.DateTimeUtc),
  requireSessionSpace: Schema.NullOr(Schema.Boolean),
  slug: Schema.String,
  startTime: Schema.DateTimeUtc,
  useParticipantsLabel: Schema.Boolean,
  useSessionCoverPlaceholders: Schema.Boolean,
  visibility: EventVisibility,
});

export type EventSettingsChanges = typeof EventSettingsChanges.Type;

export const ProposalSettingsChanges = Schema.Struct({
  allowAnonymousProposals: Schema.Boolean,
  applyDatesToCategories: Schema.Boolean,
  description: Schema.String,
  proposalEndTime: Schema.NullOr(Schema.DateTimeUtc),
  proposalStartTime: Schema.NullOr(Schema.DateTimeUtc),
});

export type ProposalSettingsChanges = typeof ProposalSettingsChanges.Type;

interface EventClock {
  readonly endTime: DateTime.Utc;
  readonly proposalEndTime: DateTime.Utc | null;
  readonly proposalStartTime: DateTime.Utc | null;
  readonly publicationTime: DateTime.Utc | null;
  readonly startTime: DateTime.Utc;
  readonly visibility: EventVisibility;
}

export const isPublished = (event: EventClock, now: DateTime.Utc) =>
  event.publicationTime !== null &&
  DateTime.isLessThanOrEqualTo(event.publicationTime, now);

export const isOpen = (event: EventClock, now: DateTime.Utc) =>
  isPublished(event, now) || event.visibility === "unlisted";

export const isLive = (event: EventClock, now: DateTime.Utc) =>
  DateTime.isLessThan(event.startTime, now) &&
  DateTime.isLessThan(now, event.endTime);

export const isEnded = (event: EventClock, now: DateTime.Utc) =>
  DateTime.isLessThan(event.endTime, now);

export const isProposalActive = (event: EventClock, now: DateTime.Utc) =>
  isOpen(event, now) &&
  event.proposalStartTime !== null &&
  event.proposalEndTime !== null &&
  DateTime.isLessThanOrEqualTo(event.proposalStartTime, now) &&
  DateTime.isLessThanOrEqualTo(now, event.proposalEndTime);

export const isProposalWindowOpen = (event: EventClock, now: DateTime.Utc) =>
  event.proposalStartTime !== null &&
  event.proposalEndTime !== null &&
  DateTime.isLessThan(event.proposalStartTime, now) &&
  DateTime.isLessThan(now, event.proposalEndTime);
