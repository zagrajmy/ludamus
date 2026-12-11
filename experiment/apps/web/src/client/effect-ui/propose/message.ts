import {
  AcceptedStep,
  CheckableStep,
  FormErrors,
  PersonalAnswers,
  ProposeStep,
} from "@zagrajmy/core/contracts";
import { Schema } from "effect";
import { UiSchema } from "effect/ui";

import { AcceptedDetails, PostedForm } from "../../propose/model.js";

export const CopyIntent = Schema.TaggedStruct("Copy", {
  sessionId: Schema.Int,
});

export const UndoIntent = Schema.TaggedStruct("Undo", {});

export const SnapshotIntent = Schema.Union([CopyIntent, UndoIntent]).pipe(
  Schema.toTaggedUnion("_tag")
);

export type SnapshotIntent = typeof SnapshotIntent.Type;

export const SubmitRefusal = Schema.Literals([
  "Invalid",
  "Throttled",
  "ClosedOpenEvent",
  "ClosedHiddenEvent",
  "NotFound",
  "SignIn",
  "CategoryRequired",
  "Unknown",
]);

export type SubmitRefusal = typeof SubmitRefusal.Type;

export const FormEntries = Schema.Array(
  Schema.Tuple([Schema.String, Schema.String])
);

export type FormEntries = typeof FormEntries.Type;

export const ProposeMessage = UiSchema.TaggedEnum({
  AcceptedStep: {
    accepted: AcceptedStep,
    data: PostedForm,
    descriptionHtml: Schema.String,
    step: CheckableStep,
  },
  BrokeAvatar: {},
  ChangedDescription: { value: Schema.String },
  ClickedBack: { from: ProposeStep },
  ClickedCopyFrom: { sessionId: Schema.Int },
  ClickedSubmitProposal: {},
  ClickedUndoCopy: {},
  CompletedNavigation: {},
  EnhancedWriteIn: { name: Schema.String },
  FailedEnhanceWriteIn: { name: Schema.String },
  FailedRequest: {},
  FailedSubmitProposal: {
    errors: FormErrors,
    reason: SubmitRefusal,
    step: Schema.NullOr(ProposeStep),
  },
  ReadForm: { data: PostedForm, intent: SnapshotIntent },
  RejectedStep: { errors: FormErrors },
  SubmittedStep: { entries: FormEntries, step: CheckableStep },
  ToggledCopyMenu: { isOpen: Schema.Boolean },
});

export type ProposeMessage = typeof ProposeMessage.Type;

export const WizardModel = Schema.Struct({
  acceptedDetails: Schema.NullOr(AcceptedDetails),
  acceptedPersonal: Schema.NullOr(PersonalAnswers),
  availability: Schema.Array(Schema.String),
  categoryId: Schema.NullOr(Schema.Int),
  copiedSnapshot: Schema.NullOr(PostedForm),
  descriptionHtml: Schema.String,
  details: Schema.NullOr(PostedForm),
  detailsDraft: PostedForm,
  enhancedWriteIns: Schema.Array(Schema.String),
  errors: FormErrors,
  formRevision: Schema.Int,
  isAvatarBroken: Schema.Boolean,
  isBusy: Schema.Boolean,
  isCopyMenuOpen: Schema.Boolean,
  personal: Schema.NullOr(PostedForm),
  personalDraft: PostedForm,
  requestFailed: Schema.Boolean,
  step: ProposeStep,
});

export type WizardModel = typeof WizardModel.Type;
