import { Schema } from "effect";

import { Locale } from "../../ui/i18n.js";

export const AcceptChoice = Schema.Struct({
  group: Schema.String,
  id: Schema.Int,
  label: Schema.String,
});

export type AcceptChoice = typeof AcceptChoice.Type;

export const ScheduleBlocker = Schema.Literals(["none", "spaces"]);

export type ScheduleBlocker = typeof ScheduleBlocker.Type;

export const AcceptFact = Schema.Struct({
  label: Schema.String,
  value: Schema.String,
});

export const BusyWindow = Schema.Struct({
  end: Schema.String,
  start: Schema.String,
});

export const ProposalAcceptFlags = Schema.Struct({
  availability: Schema.Array(Schema.String),
  blocker: ScheduleBlocker,
  busy: Schema.Record(Schema.String, Schema.Array(BusyWindow)),
  contactEmail: Schema.String,
  coverUrl: Schema.String,
  descriptionHtml: Schema.String,
  durationMinutes: Schema.Int,
  eventName: Schema.String,
  eventSlug: Schema.String,
  facilitatorName: Schema.String,
  facts: Schema.Array(AcceptFact),
  fieldValues: Schema.Array(AcceptFact),
  locale: Locale,
  offeredHint: Schema.String,
  sessionId: Schema.Int,
  spaceRequired: Schema.Boolean,
  spaces: Schema.Array(AcceptChoice),
  startTime: Schema.String,
  title: Schema.String,
});

export type ProposalAcceptFlags = typeof ProposalAcceptFlags.Type;
