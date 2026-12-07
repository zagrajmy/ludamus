import { Schema } from "effect";

export const panelActionKinds = [
  "change-status",
  "delete-category",
  "delete-facilitator",
  "delete-proposal",
  "delete-space",
  "delete-track",
  "duplicate-space",
  "restore-facilitator",
  "restore-proposal",
] as const;

export const PanelActionKind = Schema.Literals(panelActionKinds);

export type PanelActionKind = typeof PanelActionKind.Type;

export const SessionStatus = Schema.Literals([
  "accepted",
  "on_hold",
  "pending",
  "rejected",
]);

export const PanelActionRequest = Schema.Struct({
  eventSlug: Schema.String,
  kind: PanelActionKind,
  next: Schema.String,
  status: Schema.NullOr(SessionStatus),
  target: Schema.String,
});

export type PanelActionRequest = typeof PanelActionRequest.Type;
