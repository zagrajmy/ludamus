import { Schema } from "effect";

const Override = Schema.Literals(["", "true", "false"]);

export const StoredImage = Schema.Struct({
  name: Schema.String,
  url: Schema.String,
});

export type StoredImage = typeof StoredImage.Type;

export const EventSettingsValues = Schema.Struct({
  address: Schema.String,
  allowFacilitatorSessionEdit: Override,
  autoConfirmSessions: Schema.Boolean,
  description: Schema.String,
  endTime: Schema.String,
  name: Schema.String,
  parleyEnabled: Override,
  publication: Schema.String,
  publicationTime: Schema.String,
  requireSessionSpace: Override,
  slug: Schema.String,
  startTime: Schema.String,
  useParticipantsLabel: Schema.Boolean,
  useSessionCoverPlaceholders: Schema.Boolean,
});

export type EventSettingsValues = typeof EventSettingsValues.Type;

export const SphereDefaults = Schema.Struct({
  allowFacilitatorSessionEdit: Schema.Boolean,
  parleyEventsEnabled: Schema.Boolean,
  requireSessionSpace: Schema.Boolean,
});

export type SphereDefaults = typeof SphereDefaults.Type;

export const EventSettingsFlags = Schema.Struct({
  cover: Schema.OptionFromOptional(StoredImage),
  eventSlug: Schema.String,
  logo: Schema.OptionFromOptional(StoredImage),
  sphereDefaults: SphereDefaults,
  values: EventSettingsValues,
});

export type EventSettingsFlags = typeof EventSettingsFlags.Type;

export const SphereSettingsValues = Schema.Struct({
  allowFacilitatorSessionEdit: Schema.Boolean,
  encountersPolicy: Schema.String,
  eventCoverButtonsAtBottom: Schema.Boolean,
  parleyEnabled: Schema.Boolean,
  parleyEventsEnabled: Schema.Boolean,
  parleyOrganizersEnabled: Schema.Boolean,
  requireSessionSpace: Schema.Boolean,
});

export type SphereSettingsValues = typeof SphereSettingsValues.Type;

export const SphereSettingsFlags = Schema.Struct({
  logo: Schema.OptionFromOptional(StoredImage),
  name: Schema.String,
  values: SphereSettingsValues,
});

export type SphereSettingsFlags = typeof SphereSettingsFlags.Type;

export const ProposalSettingsValues = Schema.Struct({
  allowAnonymousProposals: Schema.Boolean,
  description: Schema.String,
  proposalEndTime: Schema.String,
  proposalStartTime: Schema.String,
});

export type ProposalSettingsValues = typeof ProposalSettingsValues.Type;

export const ProposalSettingsFlags = Schema.Struct({
  eventSlug: Schema.String,
  values: ProposalSettingsValues,
});

export type ProposalSettingsFlags = typeof ProposalSettingsFlags.Type;
