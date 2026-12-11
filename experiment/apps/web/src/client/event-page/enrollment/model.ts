import { EnrollFooter } from "@zagrajmy/core/enrollment/footer";
import { Schema } from "effect";

import { AvatarPerson } from "../../../ui/avatar-person.js";
import { SessionView } from "../flags.js";

export const FooterState = Schema.Struct({
  busy: Schema.Boolean,
  error: Schema.String,
  eventSlug: Schema.String,
  footer: EnrollFooter,
  notice: Schema.String,
  sessionId: Schema.Int,
  unconfirmed: Schema.Option(SessionView),
  viewer: AvatarPerson,
  viewerId: Schema.Int,
});

export type FooterState = typeof FooterState.Type;

export const FooterSeats = Schema.Struct({
  enrolledCount: Schema.Int,
  isFull: Schema.Boolean,
  seatsLeft: Schema.Int,
  waitingCount: Schema.Int,
});

export type FooterSeats = typeof FooterSeats.Type;

export const enrollmentPath = (state: FooterState) =>
  `/event/${state.eventSlug}/session/${state.sessionId}/enrollment/`;
