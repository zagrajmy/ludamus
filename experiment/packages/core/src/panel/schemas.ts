import { Schema } from "effect";

import { SessionId, UserId } from "../ids.js";
import { SessionStatus } from "../session.js";

export const PanelRole = Schema.Literals(["manager", "comms"]);

export type PanelRole = typeof PanelRole.Type;

export const PanelStats = Schema.Struct({
  hostsCount: Schema.Int,
  pendingProposals: Schema.Int,
  roomsCount: Schema.Int,
  scheduledSessions: Schema.Int,
  totalProposals: Schema.Int,
});

export type PanelStats = typeof PanelStats.Type;

export const ScheduledSession = Schema.Struct({
  endTime: Schema.DateTimeUtc,
  id: SessionId,
  spaceName: Schema.String,
  startTime: Schema.DateTimeUtc,
  title: Schema.String,
});

export type ScheduledSession = typeof ScheduledSession.Type;

export const UnscheduledSession = Schema.Struct({
  categoryName: Schema.String,
  durationMinutes: Schema.Int,
  facilitatorName: Schema.String,
  id: SessionId,
  participantsLimit: Schema.Int,
  title: Schema.String,
});

export type UnscheduledSession = typeof UnscheduledSession.Type;

export const UNSCHEDULED_LIST_LIMIT = 20;

export const SphereManager = Schema.Struct({
  id: UserId,
  name: Schema.String,
});

export type SphereManager = typeof SphereManager.Type;

export const EventSlugInput = { eventSlug: Schema.String };

export const TrackForm = Schema.Struct({
  ...EventSlugInput,
  isPublic: Schema.Boolean,
  managerIds: Schema.Array(Schema.Int),
  name: Schema.String,
  spaceIds: Schema.Array(Schema.Int),
});

export type TrackForm = typeof TrackForm.Type;

export const PublicationChoice = Schema.Literals([
  "link_only",
  "public_now",
  "scheduled",
]);

export type PublicationChoice = typeof PublicationChoice.Type;

export const SphereOverride = Schema.Literals(["", "true", "false"]);

export type SphereOverride = typeof SphereOverride.Type;

export const UploadedImage = Schema.Struct({
  dataUrl: Schema.String,
  name: Schema.String,
});

export const EventSettingsForm = Schema.Struct({
  ...EventSlugInput,
  address: Schema.String,
  allowFacilitatorSessionEdit: SphereOverride,
  autoConfirmSessions: Schema.Boolean,
  coverImage: Schema.NullOr(UploadedImage),
  coverImageClear: Schema.Boolean,
  description: Schema.String,
  endTime: Schema.String,
  logo: Schema.NullOr(UploadedImage),
  logoClear: Schema.Boolean,
  name: Schema.String,
  parleyEnabled: SphereOverride,
  publication: Schema.String,
  publicationTime: Schema.String,
  requireSessionSpace: SphereOverride,
  slug: Schema.String,
  startTime: Schema.String,
  useParticipantsLabel: Schema.Boolean,
  useSessionCoverPlaceholders: Schema.Boolean,
});

export type EventSettingsForm = typeof EventSettingsForm.Type;

export const ProposalSettingsForm = Schema.Struct({
  ...EventSlugInput,
  allowAnonymousProposals: Schema.Boolean,
  applyDatesToCategories: Schema.Boolean,
  description: Schema.String,
  proposalEndTime: Schema.String,
  proposalStartTime: Schema.String,
});

export type ProposalSettingsForm = typeof ProposalSettingsForm.Type;

export const EncountersPolicy = Schema.Literals([
  "none",
  "managers",
  "everyone",
]);

export type EncountersPolicy = typeof EncountersPolicy.Type;

export const SphereSettings = Schema.Struct({
  allowFacilitatorSessionEdit: Schema.Boolean,
  encountersPolicy: EncountersPolicy,
  eventCoverButtonsAtBottom: Schema.Boolean,
  logo: Schema.String,
  logoOriginalName: Schema.String,
  name: Schema.String,
  parleyEnabled: Schema.Boolean,
  parleyEventsEnabled: Schema.Boolean,
  parleyOrganizersEnabled: Schema.Boolean,
  requireSessionSpace: Schema.Boolean,
});

export type SphereSettings = typeof SphereSettings.Type;

export const SphereSettingsForm = Schema.Struct({
  allowFacilitatorSessionEdit: Schema.Boolean,
  confirmedEncountersDisable: Schema.Boolean,
  encountersPolicy: Schema.String,
  eventCoverButtonsAtBottom: Schema.Boolean,
  logo: Schema.NullOr(UploadedImage),
  logoClear: Schema.Boolean,
  parleyEnabled: Schema.Boolean,
  parleyEventsEnabled: Schema.Boolean,
  parleyOrganizersEnabled: Schema.Boolean,
  requireSessionSpace: Schema.Boolean,
});

export type SphereSettingsForm = typeof SphereSettingsForm.Type;

export const TrackEditForm = Schema.Struct({
  ...TrackForm.fields,
  trackSlug: Schema.String,
});

export type TrackEditForm = typeof TrackEditForm.Type;

export const TrackRef = Schema.Struct({
  ...EventSlugInput,
  trackSlug: Schema.String,
});

export const SpaceFields = {
  capacity: Schema.String,
  description: Schema.String,
  location: Schema.String,
  name: Schema.String,
};

export const SpaceForm = Schema.Struct({
  ...EventSlugInput,
  ...SpaceFields,
  parentId: Schema.NullOr(Schema.Int),
});

export type SpaceForm = typeof SpaceForm.Type;

export const SpaceEditForm = Schema.Struct({
  ...EventSlugInput,
  ...SpaceFields,
  parent: Schema.String,
  spaceId: Schema.Int,
});

export type SpaceEditForm = typeof SpaceEditForm.Type;

export const SpaceRef = Schema.Struct({
  ...EventSlugInput,
  spaceId: Schema.Int,
});

export type SpaceRef = typeof SpaceRef.Type;

export const SpaceCopy = Schema.Struct({
  ...EventSlugInput,
  spaceId: Schema.Int,
  targetEventId: Schema.Int,
});

export type SpaceCopy = typeof SpaceCopy.Type;

export const SpaceReorder = Schema.Struct({
  ...EventSlugInput,
  parentId: Schema.NullOr(Schema.Int),
  spaceIds: Schema.Array(Schema.Int),
});

export type SpaceReorder = typeof SpaceReorder.Type;

export const SavedSpace = Schema.Struct({ id: Schema.Int });

export const CopiedSpace = Schema.Struct({ eventName: Schema.String });

export const CategoryForm = Schema.Struct({
  ...EventSlugInput,
  name: Schema.String,
});

export type CategoryForm = typeof CategoryForm.Type;

export const CategoryRef = Schema.Struct({
  ...EventSlugInput,
  categorySlug: Schema.String,
});

export type CategoryRef = typeof CategoryRef.Type;

export const CategorySettingsForm = Schema.Struct({
  ...CategoryRef.fields,
  asksAvailability: Schema.Boolean,
  description: Schema.String,
  endTime: Schema.String,
  maxParticipantsLimit: Schema.String,
  minParticipantsLimit: Schema.String,
  name: Schema.String,
  startTime: Schema.String,
});

export type CategorySettingsForm = typeof CategorySettingsForm.Type;

export const SavedSlug = Schema.Struct({ slug: Schema.String });

export const Done = Schema.Struct({});

export const FacilitatorForm = Schema.Struct({
  ...EventSlugInput,
  accreditationType: Schema.String,
  assignMe: Schema.Boolean,
  displayName: Schema.String,
  isCollective: Schema.Boolean,
});

export type FacilitatorForm = typeof FacilitatorForm.Type;

export const FacilitatorEditForm = Schema.Struct({
  ...EventSlugInput,
  accreditationType: Schema.String,
  facilitatorSlug: Schema.String,
  internalComment: Schema.String,
  isCollective: Schema.Boolean,
});

export type FacilitatorEditForm = typeof FacilitatorEditForm.Type;

export const FacilitatorRef = Schema.Struct({
  ...EventSlugInput,
  facilitatorSlug: Schema.String,
});

export const ProposalRef = Schema.Struct({
  ...EventSlugInput,
  proposalId: Schema.Int,
});

export const ProposalStatusChange = Schema.Struct({
  ...ProposalRef.fields,
  status: SessionStatus,
});

export const BulkProposalStatusChange = Schema.Struct({
  ...EventSlugInput,
  proposalIds: Schema.Array(Schema.Int),
  status: SessionStatus,
});

export const BulkStatusOutcome = Schema.Struct({
  applied: Schema.Int,
  missing: Schema.Int,
  scheduled: Schema.Int,
});

export const ProposalAcceptance = Schema.Struct({
  ...ProposalRef.fields,
  spaceId: Schema.NullOr(Schema.Int),
  startTime: Schema.String,
});

export type ProposalAcceptance = typeof ProposalAcceptance.Type;

export const ProposalForm = Schema.Struct({
  ...EventSlugInput,
  categoryId: Schema.String,
  contactEmail: Schema.String,
  coverImage: Schema.NullOr(
    Schema.Struct({ dataUrl: Schema.String, name: Schema.String })
  ),
  coverImageClear: Schema.Boolean,
  description: Schema.String,
  duration: Schema.String,
  durationHours: Schema.String,
  durationMinutes: Schema.String,
  facilitatorIds: Schema.Array(Schema.Int),
  facilitatorName: Schema.String,
  minAge: Schema.String,
  participantsLimit: Schema.String,
  proposalId: Schema.NullOr(Schema.Int),
  timeSlotIds: Schema.Array(Schema.Int),
  title: Schema.String,
  trackIds: Schema.Array(Schema.Int),
});

export type ProposalForm = typeof ProposalForm.Type;

export const SavedProposal = Schema.Struct({ id: Schema.Int });

export { AccreditationType } from "../facilitator.js";

export { FacilitatorHasSessions } from "./facilitator-has-sessions.js";

export { FormError, FormErrorVars, formError } from "./form-error.js";

export { FormInvalid } from "./form-invalid.js";

export { PanelAccessDenied } from "./panel-access-denied.js";

export { ProposalScheduled } from "./proposal-scheduled.js";

export { PanelRefusalReason } from "./refusal-reason.js";
